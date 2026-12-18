// COPY-referral-words proof (D-173, D-180, D-153): 1280/390 captures of the owned seeker copy.
// Fictional data only; every /api request is answered over loopback by this script.
// Reproduce: pnpm build && node design/goal-ui/captures/copy-referral-words/capture.mjs [dist dir] [out dir]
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

const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const COMPANY = {
  slug: "wipro", name: "Wipro", initials: "WI", industry: "IT Services", location: "Bengaluru, India",
  functions: ["Engineering", "Design"], blurb: "A fictional fixture company.", domains: ["wipro.com"], openToReferrals: true,
};
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const WORK_ITEMS = {
  items: [
    { id: 11, title: "Checkout redesign", kind: "case_study", source: "Portfolio", url: "https://ada.example.com/checkout", pinned: true, visibleOnProfile: true },
    { id: 12, title: "Design system", kind: "project", source: "GitHub", url: "https://github.com/ada/system", pinned: false, visibleOnProfile: true },
  ],
};
const QUOTE = { level: 5, cost: 1, totalAvailable: 2, shortfall: 0 };
const SKIPPY_SESSIONS = {
  tailor: { step: "tailor_review", tailor: { generatedText: "Ada Byron\nSenior Product Designer\n\nSelected work: checkout redesign." }, jobSource: "link", requirements: [], facts: [], matches: [], gaps: [] },
  done: { step: "done", note: "My own note.", quote: QUOTE, createdRequestId: 42, coverageStatus: "covered", jobSource: "link", requirements: [], facts: [], matches: [], gaps: [] },
};
const MINE = {
  requests: [{ id: 1, companyDomain: "wipro.com", companyName: "Wipro", status: "pending", waitingForCoverage: false, queueStatus: "available_for_review" }],
};

await mkdir(out, { recursive: true });
const results = [];
const browser = await chromium.launch();

async function openPage(width, height, state, api) {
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
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? SEEKER : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/companies") return json(200, { companies: [COMPANY], openCount: 1 });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: false, bets: [] });
    if (url.pathname === "/api/account/both-roles-prompt") return json(200, { show: false });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: true, referrer: null, seeker: null });
    if (url.pathname === "/api/skippie/access") return json(200, { available: true });
    if (url.pathname === "/api/skippie/state") return json(200, { session: SKIPPY_SESSIONS[state.skippy] ?? null, resumes: [] });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/work-items") return json(200, WORK_ITEMS);
    if (url.pathname === "/api/ask-drafts" && method === "GET") return json(200, { draft: null });
    if (url.pathname === "/api/ask-drafts" && method === "PUT") return json(200, { draft: { ...(JSON.parse(String(request.postData() ?? "{}"))), updatedAt: "2026-12-18T00:00:00.000Z" } });
    if (url.pathname === "/api/ask-drafts" && method === "DELETE") return json(200, { ok: true });
    if (url.pathname === "/api/company-referrals/quote") return json(200, QUOTE);
    if (url.pathname === "/api/company-referrals/mine") return json(200, MINE);
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4, plan: "free" } });
    if (url.pathname === "/api/account/signup-language") return route.fulfill({ status: 204, body: "" });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/job-link/preview") return json(404, { error: "preview unavailable" });
    if (url.pathname === "/api/plans/catalog") return json(404, { error: "offline" });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/saved-roles") return json(200, { savedRoleIds: [] });
    unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "not found" });
  });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(String(error)));
  await page.goto(`${origin}${state.path}`, { waitUntil: "networkidle" });
  return { context, page, errors, unmocked };
}

for (const [label, width, height] of [["1280", 1280, 800], ["390", 390, 844]]) {
  // /explore: the "How it goes" steps say My referrals, not My asks.
  {
    const { context, page, errors, unmocked } = await openPage(width, height, { path: "/explore" }, {});
    const how = page.locator('section[aria-label="How it goes"]');
    await how.waitFor();
    const text = await how.innerText();
    assert.match(text, /You see their answer in My referrals\./);
    assert.doesNotMatch(text, /My asks/);
    await page.screenshot({ path: path.join(out, `explore-${label}.png`), fullPage: true });
    results.push({ screen: "explore", width, expected: "You see their answer in My referrals.", text, errors, unmocked });
    await context.close();
  }
  // /ask: the pinned work picker says referral request, never this ask.
  {
    const { context, page, errors, unmocked } = await openPage(width, height, { path: "/ask" }, {});
    await page.getByRole("group", { name: "Pinned work" }).waitFor();
    const text = await page.getByRole("group", { name: "Pinned work" }).innerText();
    assert.match(text, /this referral request/);
    assert.match(text, /travel with this referral request/);
    assert.doesNotMatch(text, /this ask|next ask/);
    await page.screenshot({ path: path.join(out, `ask-${label}.png`), fullPage: true });
    results.push({ screen: "ask", width, expected: "this referral request; travel with this referral request", text, errors, unmocked });
    await context.close();
  }
  // /skippy tailor_review: the primary action says referral request.
  {
    const { context, page, errors, unmocked } = await openPage(width, height, { path: "/skippy", skippy: "tailor" }, { skippy: "tailor" });
    const button = page.getByRole("button", { name: "Use it for this referral request" });
    await button.waitFor();
    assert.equal(await page.getByRole("button", { name: "Use it for this ask" }).count(), 0);
    const block = button.locator("xpath=ancestor::section[1]");
    if (await block.count()) await block.screenshot({ path: path.join(out, `skippy-tailor-${label}.png`) });
    else await button.screenshot({ path: path.join(out, `skippy-tailor-${label}.png`) });
    results.push({ screen: "skippy-tailor", width, expected: "Use it for this referral request", errors, unmocked });
    await context.close();
  }
  // /skippy done: the track link says My referrals.
  {
    const { context, page, errors, unmocked } = await openPage(width, height, { path: "/skippy", skippy: "done" }, { skippy: "done" });
    const link = page.getByRole("link", { name: "Track it under My referrals" });
    await link.waitFor();
    assert.equal(await page.getByRole("link", { name: "Track it under My asks" }).count(), 0);
    const block = link.locator("xpath=ancestor::section[1]");
    if (await block.count()) await block.screenshot({ path: path.join(out, `skippy-done-${label}.png`) });
    else await link.screenshot({ path: path.join(out, `skippy-done-${label}.png`) });
    results.push({ screen: "skippy-done", width, expected: "Track it under My referrals", errors, unmocked });
    await context.close();
  }
  // /plans coverage block: the visible state says referral request.
  {
    const { context, page, errors, unmocked } = await openPage(width, height, { path: "/plans?role=job_seeker&currency=INR" }, {});
    const row = page.getByText("A verified employee can see this referral request.");
    await row.waitFor();
    const section = page.locator('section[aria-label="Where your referral requests stand"]');
    await section.screenshot({ path: path.join(out, `plans-coverage-${label}.png`) });
    results.push({ screen: "plans-coverage", width, expected: "A verified employee can see this referral request.", errors, unmocked });
    await context.close();
  }
}

await browser.close();
await new Promise(resolve => server.close(resolve));
await writeFile(path.join(out, "results.json"), JSON.stringify(results, null, 2));
for (const r of results) console.log(`${r.screen} ${r.width}: errors=${r.errors.length} unmocked=${JSON.stringify(r.unmocked)}`);
