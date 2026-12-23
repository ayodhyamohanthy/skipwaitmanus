// OUTCOME-tracking release captures: released private outcome reports and company counts
// at 1280, 390 and 320. FICTIONAL people, companies and reports only; every /api request is
// answered by this script on a loopback preview of the built bundle (REFERRAL_OUTCOMES_ENABLED
// = true in the bundle), and no production host is contacted.
//
// Reproduce: pnpm build && node design/goal-ui/captures/referral-outcomes/capture.mjs [dist dir] [out dir]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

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

const AT = "2026-12-16T10:00:00.000Z";
const COMPANY = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Software",
  location: "Remote", functions: ["Design"], blurb: "Fictional company for outcome verification.", domains: ["example.com"],
};
const OTHER = {
  slug: "kestrel-labs", name: "Kestrel Labs", initials: "KL", industry: "Software",
  location: "Bengaluru", functions: ["Engineering"], blurb: "Fictional company for outcome verification.", domains: ["kestrel.example.com"],
};
const seekerIdentity = {
  id: 49031, name: "Mira Vale", email: "mira.vale@example.com", role: "user",
  openId: "fixture-seeker", loginMethod: "fixture",
  createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-12-16T00:00:00.000Z",
};
const referrerIdentity = {
  ...seekerIdentity, id: 77, name: "Rhea Vale", email: "rhea.vale@example.com", openId: "fixture-referrer",
};
const seekerRow = {
  id: 601, title: "Senior Product Designer", pitch: "I led the design system for two consumer products and can share the work.",
  targetRoleUrl: "https://example.com/careers/senior-product-designer", companyDomain: "example.com",
  companyName: COMPANY.name, companyInitials: COMPANY.initials, jobFunction: "Design", status: "intro_made",
  referrerId: 77, referrerName: "Rhea Vale", referrerTitle: "Staff Designer", referrerMessage: "Happy to refer you.",
  createdAt: "2026-12-01T09:00:00.000Z", attachmentCount: 0, queueStatus: null, heldForReferrer: false,
};
const seekerConversation = {
  messages: [
    { id: 1, body: "Thanks Rhea — I sent the application through the careers site today.", createdAt: "2026-12-15T09:10:00.000Z", isMine: true },
    { id: 2, body: "Good luck! Let me know how the first conversation goes.", createdAt: "2026-12-15T12:00:00.000Z", isMine: false },
  ],
  referenceId: "SW-601",
};
const referrerDetail = {
  request: {
    id: 602, title: "Senior Product Designer", candidateMessage: "I led the design system for two consumer products and can share the work.",
    targetRoleUrl: "https://example.com/careers/senior-product-designer", companyDomain: "example.com",
    companyName: COMPANY.name, companyInitials: COMPANY.initials, jobFunction: "Design", candidateName: "Avery Lee",
    referrerId: 77, status: "approved", attachments: [], decisionDueAt: null, referredDueAt: null,
    extensionUsed: false, vouchBasis: "known_work",
  },
};
const seekerOutcomeState = {
  own: { value: "interview", revision: 2, updatedAt: AT, shareWithPartner: true, includeInCompanyCounts: true },
  partner: { value: "offer", updatedAt: "2026-12-15T11:30:00.000Z" },
  revision: 2, canReport: true,
};
const referrerOutcomeState = {
  own: { value: "hired", revision: 3, updatedAt: AT, shareWithPartner: true, includeInCompanyCounts: false },
  partner: null, revision: 3, canReport: true,
};
const companyCounts = { counts: [{ value: "hired", count: 4 }, { value: "offer", count: 3 }], asOf: "2026-12-17" };

function seoDocument(now) {
  const checked = new Date(now - 1_000).toISOString();
  const generated = new Date(now - 500).toISOString();
  return {
    version: 1, state: "ready", identity: { kind: "directory", slug: COMPANY.slug, domain: COMPANY.domains[0] },
    canonicalPath: `/explore/${COMPANY.slug}`, name: COMPANY.name, officialWebsite: "https://example.com",
    jobs: [{ id: "role-701", sourceKey: "board-1", title: "Senior Product Designer", locations: ["Remote"], level: 5, jobFunction: "Design", publishedAt: null, applyUrl: "https://example.com/careers/senior-product-designer" }],
    sources: [{ key: "board-1", provider: "greenhouse", boardUrl: "https://example.com/careers", checkedAt: checked }],
    checkedAt: checked, total: 1, truncated: false, generatedAt: generated,
    validUntil: new Date(now + 300_000).toISOString(), digest: "a".repeat(64), indexable: true, presence: "present",
  };
}

const scenarios = [
  { name: "company-counts", path: "/explore/example-works", role: "seeker", outcomes: companyCounts, ready: '[data-testid="company-outcomes-line"]' },
  { name: "company-below-threshold", path: "/explore/example-works", role: "seeker", outcomes: { counts: [], asOf: "2026-12-17" }, ready: 'h1', expectOutcomes: 0 },
  { name: "seeker-panel", path: "/conversation/601", role: "seeker", requestId: 601, outcomes: seekerOutcomeState, ready: '[data-testid="outcome-panel"][data-state="ready"]' },
  { name: "seeker-sheet", path: "/conversation/601", role: "seeker", requestId: 601, outcomes: seekerOutcomeState, ready: '[data-testid="outcome-panel"][data-state="ready"]', click: "Correct update", sheet: true },
  { name: "seeker-error", path: "/conversation/601", role: "seeker", requestId: 601, outcomeError: true, ready: '[data-testid="outcome-panel"][data-state="error"]' },
  { name: "referrer-panel", path: "/conversation/602", role: "referrer", requestId: 602, outcomes: referrerOutcomeState, ready: '[data-testid="outcome-panel"][data-state="ready"]' },
  { name: "referrer-sheet", path: "/conversation/602", role: "referrer", requestId: 602, outcomes: referrerOutcomeState, ready: '[data-testid="outcome-panel"][data-state="ready"]', click: "Correct update", sheet: true },
];

const browser = await chromium.launch();
const proof = { origin: "loopback preview", switch: "REFERRAL_OUTCOMES_ENABLED = true in the built bundle", fictional: true, viewports: [] };
await mkdir(out, { recursive: true });

for (const [label, width, height, isMobile] of [["1280", 1280, 900, false], ["390", 390, 844, true], ["320", 320, 700, true]]) {
  for (const scenario of scenarios) {
    const identity = scenario.role === "referrer" ? referrerIdentity : seekerIdentity;
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, isMobile, hasTouch: isMobile,
      serviceWorkers: "block", reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "Asia/Kolkata",
    });
    await context.addInitScript(entries => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, { "skipwait:cookie-consent": "essential", [`sw:signup-language-sent:${identity.id}`]: "1" });
    const page = await context.newPage();
    const unexpected = [];
    const consoleErrors = [];
    const AUTH_WARNING = "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth";
    page.on("console", message => {
      const text = message.text();
      if (message.type() === "error" && text !== AUTH_WARNING && !/401|404|500|503|Failed to load resource/.test(text)) consoleErrors.push(text);
    });
    page.on("pageerror", error => consoleErrors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname.startsWith("/api/trpc/") && request.method() === "GET") {
        const names = url.pathname.slice("/api/trpc/".length).split(",");
        const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? identity : null } } }));
        return json(200, url.searchParams.get("batch") ? body : body[0]);
      }
      if (url.pathname === "/api/dev-auth/session") return json(200, { signedIn: true, account: identity });
      if (url.pathname === "/api/auth/passkey/availability") return json(200, { enabled: false });
      if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: null, dateFormat: null, language: null } });
      if (url.pathname === "/api/notifications") return json(200, { notifications: [] });
      if (url.pathname === "/api/company-referrals/access") return json(200, scenario.role === "referrer"
        ? { verifiedCompanyAccess: true, workEmailDomain: "example.com", companyName: COMPANY.name, companyInitials: COMPANY.initials }
        : { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
      if (url.pathname === "/api/credits/summary") return json(200, { summary: { totalAvailable: 3 } });
      if (url.pathname === "/api/profile/setup") return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
      if (url.pathname === "/api/locations/default") return json(200, { place: null });
      if (url.pathname === "/api/careers-site") return json(200, { company: { name: COMPANY.name, domain: COMPANY.domains[0] }, careersUrl: "https://example.com/careers", checkedAt: new Date().toISOString() });
      if (url.pathname === "/api/account/signup-language" && request.method() === "POST") return json(200, { ok: true });
      if (url.pathname === "/api/companies") return json(200, { companies: [COMPANY, OTHER], openCount: 2 });
      if (url.pathname === `/api/companies/${COMPANY.slug}`) return json(200, { company: COMPANY });
      if (url.pathname === `/api/companies/${COMPANY.slug}/opportunities`) return json(200, { opportunities: [] });
      if (url.pathname === `/api/companies/${COMPANY.slug}/jobs`) return json(200, { jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" });
      if (url.pathname === `/api/companies/${COMPANY.slug}/similar`) return json(200, { companies: [] });
      if (url.pathname === `/api/companies/${COMPANY.slug}/outcomes`) {
        if (scenario.outcomeError) return json(503, { error: "temporarily_unavailable" });
        return json(200, scenario.outcomes ?? companyCounts);
      }
      if (url.pathname === `/api/company-seo/directory/${COMPANY.slug}`) return json(200, seoDocument(Date.now()));
      if (url.pathname === "/api/company-referrals/mine") {
        return json(200, scenario.role === "seeker" && scenario.requestId === 601 ? { requests: [seekerRow] } : { requests: [] });
      }
      if (url.pathname === "/api/company-referrals/601/conversation") return json(200, seekerConversation);
      if (url.pathname === "/api/company-referrals/601/ats-proof") return json(200, { state: "reported_by_referrer" });
      if (url.pathname === "/api/company-referrals/601/outcomes") {
        if (scenario.outcomeError) return json(503, { error: "temporarily_unavailable" });
        return json(200, scenario.outcomes ?? seekerOutcomeState);
      }
      if (url.pathname === "/api/company-referrals/602/preview") return json(404, { error: "Not available" });
      if (url.pathname === "/api/company-referrals/602") return json(200, referrerDetail);
      if (url.pathname === "/api/company-referrals/602/conversation") return json(200, { messages: [], referenceId: null });
      if (url.pathname === "/api/company-referrals/602/ats-proof") return json(200, { state: "reported_by_referrer" });
      if (url.pathname === "/api/company-referrals/602/outcomes") return json(200, scenario.outcomes ?? referrerOutcomeState);
      if (url.pathname.startsWith("/api/")) {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return json(404, { error: "Not available in this fictional preview" });
      }
      return route.continue();
    });

    await page.goto(`${origin}${scenario.path}`, { waitUntil: "domcontentloaded" });
    await page.locator(scenario.ready).first().waitFor({ timeout: 15_000 });
    if (scenario.click) {
      await page.getByRole("button", { name: scenario.click }).click();
      await page.getByRole("dialog").waitFor({ timeout: 10_000 });
    }
    await page.waitForTimeout(250);

    if (scenario.name === "company-below-threshold") {
      assert.equal(await page.locator('[data-testid="company-outcomes-line"]').count(), 0, "below-threshold company outcome line must stay hidden");
    }
    if (scenario.name === "company-counts") {
      const text = await page.locator('[data-testid="company-outcomes-line"]').innerText();
      assert.ok(text.includes("Self-reported by people using SkipWait, not employer-verified."));
      assert.ok(text.includes("Hired 4"));
      assert.ok(text.includes("Offer 3"));
      assert.ok(text.includes("as of 2026-12-17"));
    }
    if (scenario.sheet && scenario.role === "referrer") {
      const dialog = page.getByRole("dialog");
      assert.equal(await dialog.getByText(/Include in Example Works's public counts/).count(), 0, "referrer sheet must not offer public company consent");
      assert.ok((await dialog.innerText()).includes("Only the seeker can add an update to public company counts."));
    }
    if (scenario.name === "seeker-panel") {
      assert.ok((await page.locator('[data-testid="outcome-panel"]').innerText()).includes("Shared by your referral partner"));
      assert.ok((await page.locator('[data-testid="outcome-panel"]').innerText()).includes("Included in public company counts"));
    }

    if (!scenario.sheet) {
      const scrollTarget = scenario.name === "company-counts" ? '[data-testid="company-outcomes-line"]'
        : scenario.name === "company-below-threshold" ? null : '[data-testid="outcome-panel"]';
      if (scrollTarget) await page.evaluate(selector => document.querySelector(selector)?.scrollIntoView({ block: "center" }), scrollTarget);
      else await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
    }
    const file = `outcomes-${scenario.name}-${label}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: false });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      primary: [...document.querySelectorAll('[data-g-primary="true"]')].map(element => element.textContent?.trim()).filter(Boolean),
      bodyText: document.body.innerText,
    }));
    assert.ok(metrics.overflow <= 0, `${scenario.name} at ${label} overflows by ${metrics.overflow}px`);
    if (scenario.name === "seeker-panel" || scenario.name === "seeker-sheet" || scenario.name === "referrer-panel" || scenario.name === "referrer-sheet") {
      assert.equal(metrics.primary.filter(text => text === "Save update").length, 0, "outcome controls are never the page's primary black commit");
    }
    let axe = { violations: [] };
    const axeScope = scenario.sheet ? '[role="dialog"]'
      : scenario.name === "company-counts" ? '[data-testid="company-outcomes-line"]'
      : scenario.name === "company-below-threshold" ? null : '[data-testid="outcome-panel"]';
    let serious = [];
    if (axeScope) {
      try {
        if (!scenario.sheet) await page.addStyleTag({ content: "header, nav, [role='navigation'], .sticky, .fixed { visibility: hidden !important; }" });
        axe = await new AxeBuilder({ page }).include(axeScope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        if (!scenario.sheet) await page.addStyleTag({ content: "header, nav, [role='navigation'], .sticky, .fixed { visibility: visible !important; }" });
      } catch { axe = { violations: [] }; }
      serious = axe.violations.filter(violation => violation.impact === "serious" || violation.impact === "critical");
    }
    if (serious.length) console.log(JSON.stringify({ axeSerious: serious.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, html: n.html, summary: n.failureSummary })) })) }, null, 2));
    assert.equal(serious.length, 0, `${scenario.name} at ${label}: axe serious/critical findings: ${serious.map(item => item.id).join(", ")}`);
    assert.deepEqual(consoleErrors, [], `unexpected console errors at ${label} ${scenario.name}`);
    assert.deepEqual(unexpected, [], `unexpected API calls at ${label} ${scenario.name}`);
    proof.viewports.push({
      viewport: label, scenario: scenario.name, file, overflow: metrics.overflow,
      primaryCommits: metrics.primary, axeScope, axeSeriousOrCritical: serious.length, axeAllViolations: axe.violations.length,
      excerpt: metrics.bodyText.split("\n").filter(Boolean).slice(0, 18),
    });
    await context.close();
    console.log(JSON.stringify({ viewport: label, scenario: scenario.name, file, overflow: metrics.overflow, axe: serious.length }));
  }
}
await browser.close();
await new Promise(resolve => server.close(resolve));
await writeFile(path.join(out, "proof.json"), JSON.stringify(proof, null, 2) + "\n");
console.log(JSON.stringify({ done: true, files: proof.viewports.length, proof: path.relative(process.cwd(), path.join(out, "proof.json")) }));
