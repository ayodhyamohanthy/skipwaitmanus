// Synthetic, signed-out UI proof only. No real account, provider, request or payment.
import { expect, test } from "playwright/test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import type { PublicCompany } from "../shared/companies";
import type { CompanyJobsResponse } from "../shared/jobCatalog";
import { settleConsent } from "./consent";

let preview: ViteDevServer;
const PREVIEW_ORIGIN = "http://127.0.0.1:3187";
const COMPANY: PublicCompany = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology",
  location: "Remote", functions: ["Engineering"], blurb: "Synthetic careers-list browser fixture.", domains: ["example.com"],
};
const MEANWHILE = {
  companies: [{
    slug: "northstar-labs", name: "Northstar Labs",
    jobs: [{ id: 801, title: "Staff Backend Engineer", locations: ["Remote"], applyUrl: "https://careers.northstar.example/jobs/staff-backend-engineer" }],
    syncedAt: "2026-11-20T12:00:00.000Z",
  }],
};
const CATALOG: CompanyJobsResponse = {
  jobs: [
    { id: 701, companyId: 7, sourceId: 3, externalId: "platform-1", title: "Senior Platform Engineer", rawLocation: "Bengaluru · Remote", locations: ["Bengaluru", "Remote"], workMode: "hybrid", department: "Platform", jobFunction: "Engineering", level: 5, applyUrl: "https://careers.example.com/platform-engineer", snippet: "Build reliable infrastructure and developer tooling for product teams.", publishedAt: "2026-11-19T09:00:00.000Z" },
    { id: 702, companyId: 7, sourceId: 3, externalId: "design-2", title: "Product Designer, Developer Experience", rawLocation: "Remote", locations: ["Remote"], workMode: "remote", department: "Product", jobFunction: "Design", level: 4, applyUrl: "https://careers.example.com/product-designer", snippet: "Make complex developer workflows understandable and accessible.", publishedAt: null },
  ],
  nextCursor: null,
  facets: { locations: { Bengaluru: 1, Remote: 2 }, levels: { "4": 1, "5": 1 }, functions: { Engineering: 1, Design: 1 } },
  source: { companyId: 7, provider: "greenhouse", boardToken: "example", evidenceUrl: "https://careers.example.com", status: "verified" },
  syncedAt: "2026-11-20T12:00:00.000Z", completeness: "complete",
};

test.beforeAll(async () => {
  preview = await createServer({
    configFile: new URL("../vite.config.ts", import.meta.url).pathname,
    mode: "production",
    plugins: [{
      name: "synthetic-company-jobs-preview",
      enforce: "pre",
      transform(code, id) {
        if (id.split("?")[0].endsWith("/shared/companySeo.ts")) {
          // This preview exercises the pre-SEO directory door (the rollback path); the
          // released switch is on, so turn it off here only, like the jobs switch below.
          const offSwitch = "export const COMPANY_SEO_ENABLED = false;";
          const onSwitch = "export const COMPANY_SEO_ENABLED = true;";
          if (code.includes(offSwitch)) return;
          if (!code.includes(onSwitch)) throw new Error("Company SEO switch not found in shared/companySeo.ts for this legacy-door preview");
          return { code: code.replace(onSwitch, offSwitch), map: null };
        }
        if (!id.split("?")[0].endsWith("/pages/explore/companyJobsApi.ts")) return;
        // The preview always runs with the jobs list on. Since the D-394 release the shipped switch is already on;
        // before it, the preview turned it on here. Any other form of the switch is a contract change: fail loudly.
        const offSwitch = "export const COMPANY_JOBS_ENABLED = false;";
        const onSwitch = "export const COMPANY_JOBS_ENABLED = true;";
        if (code.includes(onSwitch)) return;
        if (!code.includes(offSwitch)) throw new Error("Company jobs switch not found in companyJobsApi.ts for this synthetic preview");
        return { code: code.replace(offSwitch, onSwitch), map: null };
      },
    }],
    server: { host: "127.0.0.1", port: 3187, strictPort: true },
  });
  await preview.listen();
});
test.afterAll(async () => { await preview?.close(); });

for (const width of [1280, 390]) {
  test(`company careers jobs and truthful states at ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    let presence: PublicCompany["referrerPresence"] = "present";
    let catalog = CATALOG;
    let failJobs = false;
    const unexpected: string[] = [];
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body: object | null, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      // D-174 §6.6: opening the locked drawer reads the posting preview (a POST
      // lookup, no write). Answer it synthetically so the browse stays read-only.
      if (url.pathname === "/api/job-link/preview" && request.method() === "POST") {
        return json({ canonicalUrl: "https://careers.example.com/platform-engineer", status: "fresh", employerConfidence: "verified", companyDomain: "example.com", companyName: "Example Works" });
      }
      // PERF-first-api-cold-start (D-1024): index.html starts the API container at parse time on a route with no
      // prefetch of its own, so this session-free read now fires on the company page too. It reads nothing and
      // writes nothing; it is expected, not unexpected.
      if (url.pathname === "/api/health" && request.method() === "GET") return json({ ok: true });
      // FUNNEL-drawer-open: opening the locked drawer reports one closed-set step. Unlike the reads above this does
      // write a row, but it is an aggregate counter with no person, no session and no IP, and the server answers 204
      // whether it counted or not - so it is expected on this browse and answered here rather than counted as a write
      // the page should not make.
      if (url.pathname === "/api/funnel/step" && request.method() === "POST") return route.fulfill({ status: 204, body: "" });
      if (request.method() !== "GET") {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return json({ error: "Synthetic browse must not write" }, 405);
      }
      if (url.pathname === "/api/trpc/auth.me") return json([{ result: { data: { json: null } } }]);
      if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
      if (url.pathname === "/api/companies/example-works") return json({ company: { ...COMPANY, ...(presence ? { referrerPresence: presence } : {}) } });
      if (url.pathname === "/api/companies/example-works/jobs") return failJobs ? json({ error: "Synthetic unavailable source" }, 503) : json(catalog);
      // D-538 SEEKER-meanwhile-release: the company page asks for similar covered companies in the waiting state; one synthetic covered company answers.
      if (url.pathname === "/api/companies/example-works/similar") return json(MEANWHILE);
      // OUTCOME-tracking (D-426): the released company page reads its thresholded self-reported counts; this fictional company has none.
      if (url.pathname === "/api/companies/example-works/outcomes") return json({ counts: [], asOf: "2026-12-17" });
      // COMPANY-reply-signal (D-556): the company page's banded, dated reply signal; this fictional company has too few decisions.
      if (url.pathname === "/api/companies/example-works/reply-signal") return json({ signal: { state: "insufficient", asOf: "2026-12-17" } });
      // COMPANY-response-signal (D-104): with COMPANY_RESPONSE_SIGNAL_ENABLED on - which is what production serves, and
      // what this run now builds - the page reads the banded responsiveness signal as well as the reply signal. This
      // fictional company has too few decisions, which the client treats as "render nothing"; answering it here keeps
      // the unexpected-read guard meaningful instead of letting an expected read trip it.
      if (url.pathname === "/api/companies/example-works/response-signal") return json({ signal: { state: "insufficient" } });
      // BONUS-pages (D-590): with BONUS_PAGES_ENABLED on the page lists published referral bonuses, and none of them are
      // this fictional company's. Empty is the honest answer, not a stand-in for a missing fixture.
      if (url.pathname === "/api/company-bonuses") return json({ bonuses: [] });
      if (url.pathname === "/api/companies/example-works/opportunities") return json({ opportunities: [{ id: 91, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Employee-shared software role", targetRoleUrl: "https://careers.example.com/employee-role", location: "Remote", compensation: null, walkInAt: null, walkInEndsAt: null, postedAt: "2026-11-19T09:00:00.000Z", expiresAt: "2026-12-19T09:00:00.000Z", poster: { kind: "anonymous" } }] });
      if (url.pathname === "/api/company-demand/example-works") return json({ demand: { state: "none" } });
      // D-514: the visitor's-country lookup; an unknown country keeps every location listed, as this case expects.
      if (url.pathname === "/api/locations/default") return json({ place: null });
      if (url.pathname === "/api/careers-site") return json({ company: { name: COMPANY.name, domain: COMPANY.domains[0] ?? "example.com" }, careersUrl: null, checkedAt: null });
      // CIRCLE-release (D-565): WARM-first-routing's circle coverage reads the visitor's circles; signed out, the
      // server answers 401 and the page shows no circle line.
      if (url.pathname === "/api/circles" && request.method() === "GET") return json({ error: "Sign in to see your circles." }, 401);
      unexpected.push(`${request.method()} ${url.pathname}`);
      return json({ error: "Unregistered synthetic read" }, 501);
    });
    const section = page.getByRole("region", { name: "Jobs from the company careers site" });
    await page.goto(`${PREVIEW_ORIGIN}/explore/example-works`);
    await settleConsent(page);
    await expect(section.getByRole("heading", { name: "Senior Platform Engineer" })).toBeVisible();
    await expect(section.getByText("Verified referrers have joined", { exact: true })).toBeVisible();
    // D-174 §6.6: the jobs list now hands the picked row to the composer, so the
    // button is live and opens the drawer with that job locked (no dead button).
    const pick = section.getByRole("button", { name: "Ask for a referral" }).first();
    await expect(pick).toBeVisible();
    await pick.click();
    const drawer = page.getByTestId("goal-drawer");
    await expect(drawer.getByRole("heading", { name: "Senior Platform Engineer" })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Change job" })).toBeVisible();
    await expect(drawer.getByRole("link", { name: "View posting for Senior Platform Engineer" })).toHaveAttribute("href", CATALOG.jobs[0].applyUrl);
    // Packet §6.6 "Done when": the locked drawer captured at 1280 and 390.
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath(`company-jobs-locked-${width}.png`), fullPage: true });
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(drawer).toHaveCount(0);
    // D-562 (#3031): the row's title is the link to the original posting.
    await expect(section.getByRole("link", { name: "Senior Platform Engineer", exact: true })).toHaveAttribute("href", CATALOG.jobs[0].applyUrl);
    await expect(page.getByText("Employee-shared software role", { exact: true })).toBeVisible();
    expect(await page.getByText("Employee-shared software role", { exact: true }).evaluate((element, selector) => {
      const list = document.querySelector(selector);
      return Boolean(list && (element.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING));
    }, '[aria-label="Jobs from the company careers site"]')).toBe(true);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath(`company-jobs-present-${width}.png`), fullPage: true });

    presence = "none";
    await page.reload();
    // D-439: no dead end; the request goes to the company's employees as they join.
    await expect(section.getByText("Request now · goes to Example Works employees as they join", { exact: true })).toBeVisible();
    await expect(section.getByTestId("company-jobs-waiting-explainer")).toBeVisible();
    await expect(section.getByRole("button", { name: "Copy company link" })).toBeVisible();
    await expect(section.getByRole("heading", { name: "Senior Platform Engineer" })).toBeVisible();
    // D-538: Meanwhile shows the server's covered company and open job as real, named, 44px links with no number or employee field.
    const meanwhile = section.getByRole("region", { name: "Meanwhile" });
    await expect(meanwhile).toBeVisible();
    const alternative = meanwhile.getByRole("link", { name: "Northstar Labs", exact: true });
    await expect(alternative).toHaveAttribute("href", "/explore/northstar-labs");
    const alternativeJob = meanwhile.getByRole("link", { name: "Staff Backend Engineer, Remote (opens in a new tab)", exact: true });
    await expect(alternativeJob).toHaveAttribute("href", "https://careers.northstar.example/jobs/staff-backend-engineer");
    await expect(alternativeJob).toHaveAttribute("rel", "noopener noreferrer");
    expect(await meanwhile.innerText()).not.toMatch(/\d/);
    for (const link of [alternative, alternativeJob]) expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await section.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
    await section.screenshot({ path: testInfo.outputPath(`company-jobs-none-${width}.png`) });

    presence = undefined;
    catalog = { ...CATALOG, completeness: "partial" };
    await page.reload();
    await expect(section.getByText("This list is partial and may omit openings.")).toBeVisible();
    await expect(section.getByText("Request now · goes to Example Works employees as they join", { exact: true })).toHaveCount(0);
    await expect(section.getByRole("button", { name: "Copy company link" })).toHaveCount(0);
    await section.screenshot({ path: testInfo.outputPath(`company-jobs-unknown-partial-${width}.png`) });

    catalog = { ...CATALOG, jobs: [] };
    await page.reload();
    await expect(section.getByText("No jobs were returned by this careers source.")).toBeVisible();
    // XP-company-jobs-scannable: on phones the filters sit behind one "Filters" button (D-430 compact filters).
    if (width === 390) await section.getByRole("button", { name: /^Filters/ }).click();
    await section.getByLabel("Location", { exact: true }).selectOption("Remote");
    await expect(section.getByText("No listed jobs match these filters.")).toBeVisible();
    await section.screenshot({ path: testInfo.outputPath(`company-jobs-filter-empty-${width}.png`) });
    await section.getByRole("button", { name: "Clear filters" }).click();
    await expect(section.getByText("No jobs were returned by this careers source.")).toBeVisible();

    catalog = { ...CATALOG, jobs: [], source: null, completeness: "unavailable" };
    await page.reload();
    await expect(section.getByText(/No listed jobs we can read yet for Example Works/)).toBeVisible();
    await expect(section.getByRole("button", { name: "Paste a job link" })).toBeVisible();
    await section.screenshot({ path: testInfo.outputPath(`company-jobs-unavailable-${width}.png`) });

    failJobs = true;
    await page.reload();
    await expect(section.getByText("We couldn’t load jobs from the careers site.", { exact: true })).toBeVisible();
    await section.screenshot({ path: testInfo.outputPath(`company-jobs-error-${width}.png`) });
    failJobs = false;
    catalog = CATALOG;
    await section.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(section.getByRole("heading", { name: "Senior Platform Engineer" })).toBeVisible();
    expect(await section.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
    expect(unexpected).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}
for (const width of [320, 360, 390, 1280]) {
  test(`signed-out /jobs discovery header fits at ${width}`, async ({ page }, testInfo) => {
    const unexpected: string[] = [];
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.setViewportSize({ width, height: width === 1280 ? 800 : width === 390 ? 664 : 568 });
    await page.route("**/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body: object | null, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      // PERF-first-api-cold-start (D-1024): index.html starts the API container at parse time on a route with no
      // prefetch of its own, so this session-free read now fires on the company page too. It reads nothing and
      // writes nothing; it is expected, not unexpected.
      if (url.pathname === "/api/health" && request.method() === "GET") return json({ ok: true });
      // FUNNEL-drawer-open: opening the locked drawer reports one closed-set step. Unlike the reads above this does
      // write a row, but it is an aggregate counter with no person, no session and no IP, and the server answers 204
      // whether it counted or not - so it is expected on this browse and answered here rather than counted as a write
      // the page should not make.
      if (url.pathname === "/api/funnel/step" && request.method() === "POST") return route.fulfill({ status: 204, body: "" });
      if (request.method() !== "GET") {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return json({ error: "Signed-out header check must stay read-only" }, 405);
      }
      if (url.pathname === "/api/trpc/auth.me") return json([{ result: { data: { json: null } } }]);
      if (url.pathname === "/api/jobs") return json({ jobs: [] });
      return json({});
    });

    await page.goto(`${PREVIEW_ORIGIN}/jobs`);
    await expect(page.getByRole("link", { name: "Roles", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Openings", exact: true })).toBeVisible();
    // SCORECARD-nav-shell (owner, 21 Dec 2026, UX verdict 4): the phone /jobs header is the app shell, whose
    // Sign in is a link because it is navigation; the desktop discovery header opens the sign-in flow in
    // place with a GoalButton, which is the same door and stays a button. The assertion accepts either, and
    // the 44 px target is asserted where a phone actually taps it. The tap-target violation was the job title
    // link and the Details button, never this control.
    const signIn = page.getByRole("link", { name: "Sign in", exact: true })
      .or(page.getByRole("button", { name: "Sign in", exact: true })).first();
    await expect(signIn).toBeVisible();
    const box = await signIn.boundingBox();
    const layout = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
    }));
    expect(layout.documentWidth).toBeLessThanOrEqual(width);
    expect(layout.bodyWidth).toBeLessThanOrEqual(width);
    if (!box) throw new Error("The visible Sign in control has no layout box");
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    if (width <= 390) expect(box.height, "the phone Sign in link is a 44 px target").toBeGreaterThanOrEqual(44);
    expect(unexpected).toEqual([]);
    expect(pageErrors).toEqual([]);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath(`jobs-header-${width}.png`), fullPage: false });
  });
}
