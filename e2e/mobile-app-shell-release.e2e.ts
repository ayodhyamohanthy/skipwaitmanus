// MOBILE-app-shell-release (D-459): the released phone app shell, journeyed against the shared MySQL
// E2E server's built bundle with MOBILE_APP_SHELL really on (no transform). Signed-out, seeker and
// referrer phones at 390x664, 360x780 and 320x568 move with the bottom tabs and back arrows, keep each tab's
// scroll, pull to refresh, and never show a website footer; 1280 keeps the desktop rail and frame.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page, TestInfo } from "playwright/test";
import { z } from "zod";
import { adminCompanyListResponseSchema, adminCompanyResponseSchema } from "../shared/companies";
import { devSignIn, dismissBothRolesPromptIfShown, expect, expectCreated, REASONS, resumePdfBuffer, SEEDED_REFERRER_EMAIL, sendAsk, test } from "./fixtures";
import { settleConsent } from "./consent";
import { capture } from "./mobileV2Capture";

const root = fileURLToPath(new URL("../", import.meta.url));
const RELEASED = "export const MOBILE_APP_SHELL = true;";
// GATE-origin-follows-base (1 Jan 2027): the gate runs the journeys through a proxy and passes that proxy as
// E2E_BASE_URL, so the page's origin is the proxy's, not the container's port. Pinning the container port here made
// this file's isolate() abort every request as blockedbyclient - ten failures in run 53083851124 that measured this
// constant rather than the site. The order matches e2e/playwright.config.ts: the external base first, then the port.
const ORIGIN = process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3100}`;
let slug = "";
let companyName = "";

type Marked = Window & { __appShellDocument?: string };
// No signed-in traces are kept, as in mobile-v2-release.
test.use({ serviceWorkers: "block", trace: "off" });

test.beforeAll(async ({ request }) => {
  // The released source itself: the switch reads true on disk, exactly once.
  const source = readFileSync(join(root, "shared/mobileApp.ts"), "utf8");
  expect(source.split(RELEASED).length - 1, `Released switch in shared/mobileApp.ts: ${RELEASED}`).toBe(1);
  const seed = z.object({ accounts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(join(root, "e2e/.auth/seed.json"), "utf8")));
  const cookie = seed.accounts["qa.admin@example.com"];
  if (!cookie) throw new Error("Seeded administrator session is required");
  const headers = { Cookie: `app_session_id=${cookie}` };
  const listed = await request.get("/api/admin/companies?q=acme", { headers });
  expect(listed.status()).toBe(200);
  let company = adminCompanyListResponseSchema.parse(await listed.json()).companies.find(item => item.primaryDomain === "acme.example");
  if (!company) {
    const created = await request.post("/api/admin/companies", { headers, data: {
      name: "acme.example", slug: "acme-e2e", initials: "AC", industry: "Technology", location: "Remote",
      functions: ["Design", "Engineering"], blurb: "Synthetic E2E employer.", primaryDomain: "acme.example", status: "listed",
    } });
    expect(created.status()).toBe(201);
    company = adminCompanyResponseSchema.parse(await created.json()).company;
  }
  expect(company.status).toBe("listed");
  slug = company.slug;
  companyName = company.name;
});

async function isolate(context: BrowserContext) {
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    // D-510/D-538 arrival prompt: this POST only issues a local One Tap nonce and cookie; it contacts no provider and signs nobody in (/one-tap/verify stays refused).
    if (route.request().method() === "POST" && url.pathname === "/api/auth/one-tap/ceremony") return route.continue();
    // Never contact an email provider or payment endpoint accidentally.
    if (route.request().method() !== "GET" && /^\/api\/(?:auth\/|chargebee\/|payments?\/)/.test(url.pathname) && url.pathname !== "/api/auth/passkey/login/options") {
      throw new Error(`Unexpected provider mutation: ${url.pathname}`);
    }
    return route.continue();
  });
}

async function searchFromLanding(page: Page, words: string): Promise<void> {
  await expect(page.getByTestId("landing-bar-tabs")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Job title or job link", exact: true }).fill(words);
  await page.getByRole("button", { name: "Search", exact: true }).click();
}
/**
 * SEARCH-latency (owner, 24 Dec 2026): the landing's search reaches /explore only after the company lookup
 * answers, so on a loaded runner the URL arrives later than a default assertion allows. Sightings on e84615949
 * and 206bfb18f, and again on 1d5aed48d (phone 320x568, 15.5 s at line 231). The wait keeps its meaning - the
 * URL must be /explore - but uses the run's navigation budget, and a failure names what the page did instead
 * of only the URL it wanted.
 */
const EXPLORE_WAIT_MS = 30_000;
function recordApi(page: Page): string[] {
  const seen: string[] = [];
  page.on("response", response => {
    try {
      const url = new URL(response.url());
      if (url.pathname.startsWith("/api/")) seen.push(`${response.status()} ${url.pathname}`);
    } catch { /* not a URL we can read: not evidence either way */ }
  });
  return seen;
}
async function expectExplore(page: Page, seen: string[] = []): Promise<void> {
  try {
    await expect(page).toHaveURL(/\/explore/, { timeout: EXPLORE_WAIT_MS });
  } catch (error) {
    const state = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 300) }))
      .catch(() => ({ url: page.url(), text: "(page unreadable)" }));
    throw new Error(`the landing search did not reach /explore within ${EXPLORE_WAIT_MS} ms; url=${state.url}; api seen=${JSON.stringify(seen.slice(-8))}; page text=${JSON.stringify(state.text)}; ${(error as Error).message}`);
  }
}

const bottomBar = (page: Page) => page.locator("nav[data-goal-bottom-bar]");
const tab = (page: Page, name: string) => bottomBar(page).getByRole("link", { name, exact: true });
const topBack = (page: Page) => page.locator("header").getByRole("link", { name: "Back", exact: true });

/** The Alerts door: the bottom-bar tab when the shell offers one, else the header control. */
async function alertsControl(page: Page): Promise<Locator> {
  const barTab = tab(page, "Alerts");
  if ((await barTab.count()) > 0) return barTab.first();
  return page.locator("header").getByRole("link", { name: "Alerts", exact: true }).first();
}

/** A finger tap at the control's centre: unlike a scripted click, it never scrolls the page first. */
async function tap(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  // A tab or back move cross-fades for 200 ms; a finger lands after it, on the settled screen.
  await expect.poll(() => page.evaluate(() => document.getAnimations().some(animation => {
    const effect = animation.effect;
    return effect instanceof KeyframeEffect && (effect.pseudoElement ?? "").startsWith("::view-transition");
  })), "no view transition is running").toBe(false);
  const box = await target.boundingBox();
  if (!box) throw new Error("No box to tap");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** Marks this document; a tab or back move that reloads the page loses the mark. */
async function markDocument(page: Page, mark: string) {
  await page.evaluate(value => { (window as Marked).__appShellDocument = value; }, mark);
}
async function expectSameDocument(page: Page, mark: string) {
  expect(await page.evaluate(() => (window as Marked).__appShellDocument ?? null), "moved in place, no page reload").toBe(mark);
}

/** The app-shell contract on a phone screen, then the shared viewport capture (overflow and controls). */
async function phoneScreen(page: Page, info: TestInfo, name: string, controls: Locator[] = [], { tabs = true } = {}) {
  const shell = page.locator("[data-mobile-app-shell]");
  await expect(shell).toHaveCount(1);
  await expect(page.getByTestId("goal-shell")).toHaveCount(1);
  // An app screen, not a website: no page footer landmark and no website header.
  await expect(page.getByRole("contentinfo")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "skipwait.me home", exact: true })).toHaveCount(0);
  if (tabs) {
    await expect(bottomBar(page)).toBeVisible();
    const viewport = page.viewportSize();
    if (!viewport) throw new Error("No viewport");
    const targets = bottomBar(page).locator(":scope > a, :scope button");
    const count = await targets.count();
    expect(count, "three or four tabs plus More").toBeGreaterThanOrEqual(4);
    for (let index = 0; index < count; index += 1) {
      const box = await targets.nth(index).boundingBox();
      if (!box) throw new Error(`Bottom bar target ${index} has no box`);
      expect(box.height, `bottom bar target ${index} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `bottom bar target ${index} width`).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(box.y + box.height, "the bar sits on the first screen").toBeLessThanOrEqual(viewport.height + 0.5);
    }
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow, "document.documentElement.scrollWidth <= viewport width").toBeLessThanOrEqual(0);
  await capture(page, info, `app-shell-${name}`, controls);
}

/** A keyboard user reaches the bottom bar and sees where focus is. */
async function expectKeyboardFocusOnTabs(page: Page) {
  await page.evaluate(() => { window.scrollTo(0, 0); (document.activeElement as HTMLElement | null)?.blur(); });
  let inBar = false;
  for (let press = 0; press < 200 && !inBar; press += 1) {
    await page.keyboard.press("Tab");
    inBar = await page.evaluate(() => Boolean(document.activeElement?.closest("nav[data-goal-bottom-bar]")));
  }
  expect(inBar, "Tab reaches the bottom bar").toBe(true);
  const ring = await page.evaluate(() => {
    const active = document.activeElement;
    if (!active) return null;
    const style = getComputedStyle(active);
    return { focusVisible: active.matches(":focus-visible"), boxShadow: style.boxShadow, outlineStyle: style.outlineStyle };
  });
  expect(ring?.focusVisible).toBe(true);
  expect(ring && (ring.boxShadow !== "none" || ring.outlineStyle !== "none"), "a visible focus ring").toBe(true);
}

/** A touch pull from the top of the screen: the shell re-reads the screen's data without moving the page. */
async function pullToRefresh(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => {
    const target = document.querySelector("main") ?? document.body;
    const at = (y: number) => [new Touch({ identifier: 1, target, clientX: 160, clientY: y })];
    target.dispatchEvent(new TouchEvent("touchstart", { touches: at(140), bubbles: true }));
    for (const y of [180, 230, 280, 320]) target.dispatchEvent(new TouchEvent("touchmove", { touches: at(y), bubbles: true }));
    target.dispatchEvent(new TouchEvent("touchend", { touches: [], bubbles: true }));
  });
}

/** The Find search box: D-506's name, resolved inside the visible search bar (the typeahead is a combobox). */
function searchBox(page: Page) {
  return page.locator('[data-testid="goal-search-input"]:visible').getByRole("combobox", { name: "Job title, company or job link", exact: true }).first();
}

/** A signed-in seeker sends one request to the seeded company from Find's company drawer; returns its id. */
async function sendRequestFromFind(context: BrowserContext, page: Page, marker: string): Promise<number> {
  const jobLink = `https://careers.acme.example/jobs/${marker}-product-designer`;
  await context.route("**/api/job-link/preview", route => route.fulfill({ json: {
    canonicalUrl: jobLink, status: "fresh", employerConfidence: "verified", companyDomain: "acme.example", companyName,
  } }));
  // D-506 renamed the company box to "Job title, company or job link"; the typeahead renders it as a combobox.
  const companyInput = searchBox(page);
  await companyInput.fill(companyName);
  // The panel re-renders while the company directory finishes loading and can clear this field, which reads as
  // "Type a company name to search." and leaves the commit button disabled with nothing to wait for. Fill again if
  // the value was lost, and prove the field holds it before waiting on the button.
  if ((await companyInput.inputValue()) !== companyName) await companyInput.fill(companyName);
  await expect(companyInput).toHaveValue(companyName);
  const find = page.getByTestId("search-dual-bar").getByRole("button", { name: "Search", exact: true });
  // /api/search may wait on live worldwide company discovery (a 4 s timeout per upstream call on slow CI networks);
  // wait out those bounded calls instead of treating the button as broken at the default 15 s.
  try {
    await expect(find).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll('[data-testid="search-dual-bar"] button')).find(element => (element.textContent ?? "").trim() === "Search");
      const describedBy = button?.getAttribute("aria-describedby") ?? "";
      const reason = describedBy ? document.getElementById(describedBy)?.textContent ?? null : null;
      const input = document.querySelector<HTMLInputElement>('input[aria-label="Job title, company or job link"]');
      return {
        reason, inputValue: input?.value ?? null,
        statuses: Array.from(document.querySelectorAll('[role="status"], [role="alert"]')).map(element => (element.textContent ?? "").trim()).filter(Boolean),
        path: `${location.pathname}${location.search}`,
      };
    });
    console.error("FIND_BUTTON_DISABLED", JSON.stringify(diagnostic));
    throw error;
  }
  await find.click();
  await expect.poll(() => new URL(page.url()).searchParams.get("company")).toBe(slug);
  const drawer = page.getByTestId("goal-drawer");
  await drawer.getByLabel("Job link", { exact: true }).fill(jobLink);
  await drawer.getByLabel("Job link", { exact: true }).blur();
  await drawer.getByPlaceholder(/One result/).fill(`${marker}: Built an accessible onboarding flow used by forty teams.`);
  await drawer.getByPlaceholder(/Another result/).fill(REASONS[1]);
  await drawer.getByPlaceholder(/A third reason/).fill(REASONS[2]);
  await drawer.locator('input[type="file"]').setInputFiles({ name: `${marker}-resume.pdf`, mimeType: "application/pdf", buffer: resumePdfBuffer() });
  const response = page.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === "/api/company-referrals");
  const { status } = await sendAsk(page);
  expectCreated(status);
  const requestId = z.object({ requestId: z.number().int().positive() }).parse(await (await response).json()).requestId;
  await expect(drawer.getByText(`Referral request sent to ${companyName}.`, { exact: true })).toBeVisible();
  // The released first-request sheet sits above the drawer; dismiss it before closing.
  await dismissBothRolesPromptIfShown(page);
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  return requestId;
}

for (const viewport of [{ width: 390, height: 664 }, { width: 360, height: 780 }, { width: 320, height: 568 }]) {
  test.describe(`phone ${viewport.width}x${viewport.height}`, () => {
    test.use({ hasTouch: true, contextOptions: { hasTouch: true } });

    test(`signed out: search to a company, then /jobs and back, in the app shell`, async ({ context, page }, info) => {
      test.setTimeout(120_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      await page.goto("/");
      await settleConsent(page);
      const apiSeen = recordApi(page);
      await searchFromLanding(page, companyName);
      await expectExplore(page, apiSeen);
      await expect(searchBox(page)).toBeVisible();
      await phoneScreen(page, info, `signed-out-explore-${viewport.width}`, [tab(page, "Find")]);
      await expect(tab(page, "Find")).toHaveAttribute("aria-current", "page");
      // Signed out there is no back arrow on a tab, and the referrer door stays in the bar.
      await expect(topBack(page)).toHaveCount(0);
      await expect(page.locator("header").getByTestId("goal-give-referral")).toBeVisible();
      await expectKeyboardFocusOnTabs(page);

      // /jobs joins the shell on phones, with Find active and a back arrow instead of the door.
      await page.goto("/jobs");
      await expect(page.getByRole("navigation", { name: "Discover" })).toBeVisible();
      await phoneScreen(page, info, `signed-out-jobs-${viewport.width}`, [topBack(page), tab(page, "Find")]);
      await expect(tab(page, "Find")).toHaveAttribute("aria-current", "page");
      await expect(page.locator("header").getByTestId("goal-give-referral")).toHaveCount(0);
      const back = await topBack(page).boundingBox();
      expect(back && back.width >= 44 && back.height >= 44, "the back arrow is a 44 px target").toBe(true);
      await markDocument(page, "signed-out-jobs");
      await tap(page, topBack(page));
      await expect(page).toHaveURL(`${ORIGIN}/explore`);
      await expectSameDocument(page, "signed-out-jobs");
      await expect(searchBox(page)).toBeVisible();

      // My referrals signed out is not a dead end: it asks the person to sign in.
      await tap(page, tab(page, "My referrals"));
      await expect(page).toHaveURL(`${ORIGIN}/requests`);
      await expectSameDocument(page, "signed-out-jobs");
      await expect(page.getByRole("link", { name: /sign in/i }).or(page.getByRole("button", { name: /sign in/i })).first()).toBeVisible();
      await phoneScreen(page, info, `signed-out-requests-${viewport.width}`);
    });

    test(`seeker: company, request, My referrals by tab, pull to refresh, back arrows`, async ({ context, page }, info) => {
      test.setTimeout(180_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      let requestId: number | undefined;
      const marker = `app-shell-${viewport.width}-${Date.now()}`;
      try {
        await devSignIn(context, "App Shell Seeker");
        await page.goto("/explore");
        await phoneScreen(page, info, `seeker-find-${viewport.width}`, [tab(page, "Find"), tab(page, "My referrals"), tab(page, "Inbox")]);
        requestId = await sendRequestFromFind(context, page, marker);

        // Find keeps its place: scroll, leave by tab, come back by tab.
        await page.evaluate(() => window.scrollTo(0, 240));
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(240);
        const findScroll = 240;
        await markDocument(page, "seeker");
        await tap(page, tab(page, "My referrals"));
        await expect(page).toHaveURL(`${ORIGIN}/requests`);
        await expectSameDocument(page, "seeker");
        await expect(tab(page, "My referrals")).toHaveAttribute("aria-current", "page");
        await expect.poll(() => page.evaluate(() => window.scrollY), "a tab opens at its top").toBe(0);
        const row = page.getByText(companyName).first();
        await expect(row).toBeVisible();
        await phoneScreen(page, info, `seeker-my-referrals-${viewport.width}`, [tab(page, "My referrals")]);

        // Pull to refresh re-reads My referrals in place.
        const reread = page.waitForRequest(result => result.method() === "GET" && new URL(result.url()).pathname === "/api/company-referrals/mine");
        await pullToRefresh(page);
        await reread;
        await expectSameDocument(page, "seeker");
        await expect(row).toBeVisible();
        // Offline, a pull keeps what is on screen readable; back online the next pull re-reads.
        // ASK-assertion-method (31 Dec 2026): "no Refreshing… status and the row is visible" also holds when the
        // synthetic touch never reached the handler, so on its own it measured the harness. The pull's own delivery is
        // asserted now: the shell's refetch asks for the data even offline, and that request is what a person's pull
        // produces. usePullToRefresh swallows the failure on purpose (client/src/hooks/usePullToRefresh.ts:54, "the
        // screen keeps its own error state; the pull only re-reads"), so the content staying readable is the product's
        // whole answer here. There is no offline affordance to assert; adding one would be a product change, not a
        // test change, and this lane does not make those.
        await context.setOffline(true);
        const offlineAttempt = page.waitForRequest(
          result => result.method() === "GET" && new URL(result.url()).pathname === "/api/company-referrals/mine",
          { timeout: 15_000 },
        ).catch(() => null);
        await pullToRefresh(page);
        expect(await offlineAttempt, "the pull reached the shell and it asked for the data, offline").not.toBeNull();
        await expect(page.getByRole("status").filter({ hasText: "Refreshing…" })).toHaveCount(0, { timeout: 15_000 });
        await expect(row).toBeVisible();
        await phoneScreen(page, info, `seeker-my-referrals-offline-${viewport.width}`);
        await context.setOffline(false);
        const online = page.waitForRequest(result => result.method() === "GET" && new URL(result.url()).pathname === "/api/company-referrals/mine");
        await pullToRefresh(page);
        await online;
        await expect(row).toBeVisible();

        await tap(page, tab(page, "Inbox"));
        await expect(page).toHaveURL(`${ORIGIN}/inbox`);
        await expectSameDocument(page, "seeker");
        await phoneScreen(page, info, `seeker-inbox-${viewport.width}`, [tab(page, "Inbox")]);
        await tap(page, tab(page, "Find"));
        await expectExplore(page);
        await expectSameDocument(page, "seeker");
        await expect.poll(() => page.evaluate(() => window.scrollY), "Find returns to where it was").toBe(findScroll);
        await expectKeyboardFocusOnTabs(page);

        // Detail screens: Alerts and Roles get a back arrow that returns to Find in place.
        // The journey asserts the back arrow, not which chrome carries the Alerts door: the newer shell
        // makes it a bottom-bar tab, this branch's shell keeps it as the header control.
        await tap(page, await alertsControl(page));
        await expect(page).toHaveURL(`${ORIGIN}/alerts`);
        await phoneScreen(page, info, `seeker-alerts-${viewport.width}`, [topBack(page)]);
        await markDocument(page, "alerts");
        await tap(page, topBack(page));
        await expect(page).toHaveURL(`${ORIGIN}/explore`);
        await expectSameDocument(page, "alerts");
        await page.goto("/jobs");
        await phoneScreen(page, info, `seeker-jobs-${viewport.width}`, [topBack(page), tab(page, "Find")]);
        await markDocument(page, "jobs");
        await tap(page, topBack(page));
        await expect(page).toHaveURL(`${ORIGIN}/explore`);
        await expectSameDocument(page, "jobs");

        // The request's own conversation keeps its own back link, never a second arrow.
        await page.goto(`/conversation/${requestId}`);
        await expect(page.getByRole("link", { name: "My referrals", exact: true }).first()).toBeVisible();
        await expect(topBack(page)).toHaveCount(0);
        await phoneScreen(page, info, `seeker-conversation-${viewport.width}`);
      } finally {
        if (requestId !== undefined) {
          const result = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
          expect(result.status(), "Withdraw only this test's own request").toBe(200);
        }
      }
    });

    test(`referrer: home, Queue by tab, accept to the conversation, back`, async ({ context, page, referrerPage }, info) => {
      test.setTimeout(180_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await referrerPage.setViewportSize(viewport);
      await isolate(context);
      await isolate(referrerPage.context());
      let requestId: number | undefined;
      let accepted = false;
      const marker = `app-shell-referrer-${viewport.width}-${Date.now()}`;
      try {
        // A request for the referrer to see, sent by a fresh seeker through the real composer.
        await devSignIn(context, "App Shell Candidate");
        await page.goto("/explore");
        requestId = await sendRequestFromFind(context, page, marker);
        const access = await referrerPage.context().request.get("/api/company-referrals/access");
        expect(access.status()).toBe(200);
        expect(z.object({ verifiedCompanyAccess: z.literal(true) }).passthrough().parse(await access.json()).verifiedCompanyAccess).toBe(true);
        expect(SEEDED_REFERRER_EMAIL.endsWith("@acme.example")).toBe(true);

        await referrerPage.goto("/");
        await settleConsent(referrerPage);
        await expect(referrerPage).toHaveURL(/\/referrer-home$/);
        await phoneScreen(referrerPage, info, `referrer-home-${viewport.width}`, [tab(referrerPage, "Queue")]);
        // A verified referrer gets the Queue tab and never the "Give a referral" door.
        await expect(referrerPage.getByTestId("goal-give-referral")).toHaveCount(0);
        await markDocument(referrerPage, "referrer");
        await tap(referrerPage, tab(referrerPage, "Queue"));
        await expect(referrerPage).toHaveURL(`${ORIGIN}/queue`);
        await expectSameDocument(referrerPage, "referrer");
        await expect(tab(referrerPage, "Queue")).toHaveAttribute("aria-current", "page");
        await expect(referrerPage.getByRole("heading", { name: "Referral queue", exact: true })).toBeVisible();
        await expect(referrerPage.getByRole("list").getByRole("listitem").first()).toBeVisible();
        await phoneScreen(referrerPage, info, `referrer-queue-${viewport.width}`, [tab(referrerPage, "Queue")]);
        await expectKeyboardFocusOnTabs(referrerPage);
        // Queue rows show the role, not the note, so open this test's own request by its link.
        await referrerPage.goto(`/queue?request=${requestId}`);
        const detail = referrerPage.getByRole("region", { name: "Request detail" });
        await expect(detail.getByText(new RegExp(marker)).first()).toBeVisible();
        const accept = detail.getByRole("button", { name: "Accept & connect", exact: true });
        await expect(accept).not.toHaveAttribute("aria-disabled", "true");
        await phoneScreen(referrerPage, info, `referrer-request-${viewport.width}`, [accept], { tabs: false });
        const decision = referrerPage.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === `/api/company-referrals/${requestId}/one-click-review`);
        await accept.click();
        // FIRSTVISIT-accept-confirm: the button opens the accept step; its ticked Accept decides.
        const acceptStep = detail.getByRole("group", { name: "Accept this request" });
        await acceptStep.getByRole("radio", { name: "I know their work" }).check();
        await acceptStep.getByRole("checkbox").check();
        await acceptStep.getByRole("button", { name: "Accept", exact: true }).click();
        expect((await decision).status()).toBe(200);
        accepted = true;
        await expect(referrerPage).toHaveURL(new RegExp(`/conversation/${requestId}$`));
        await expect(referrerPage.getByRole("region", { name: "The referral request" }).getByText("App Shell Candidate", { exact: true })).toBeVisible();
        // The conversation draws its own back link; the shell adds no second arrow.
        const ownBack = referrerPage.getByRole("link", { name: /^(Referral queue|Inbox)$/ }).first();
        await expect(ownBack).toBeVisible();
        await expect(topBack(referrerPage)).toHaveCount(0);
        await phoneScreen(referrerPage, info, `referrer-conversation-${viewport.width}`, [ownBack]);
        await markDocument(referrerPage, "conversation");
        await ownBack.click();
        await expect(referrerPage).toHaveURL(/\/(queue|inbox)$/);
        await expectSameDocument(referrerPage, "conversation");

        // Impact is a detail screen of the Queue: its back arrow returns there in place.
        await referrerPage.goto("/referrer/impact");
        await phoneScreen(referrerPage, info, `referrer-impact-${viewport.width}`, [topBack(referrerPage)]);
        await markDocument(referrerPage, "impact");
        await tap(referrerPage, topBack(referrerPage));
        await expect(referrerPage).toHaveURL(`${ORIGIN}/queue`);
        await expectSameDocument(referrerPage, "impact");
      } finally {
        if (requestId !== undefined) {
          if (accepted) {
            const back = await referrerPage.request.post(`/api/company-referrals/${requestId}/step-back`);
            expect(back.status()).toBe(200);
          }
          const result = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
          expect(result.status(), "Withdraw only this test's own request").toBe(200);
        }
      }
    });
  });
}

test("desktop 1280x800 keeps the rail, the top bar and the website /jobs frame with the shell on", async ({ context, page, referrerPage }, info) => {
  test.setTimeout(120_000);
  context.setDefaultNavigationTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await referrerPage.setViewportSize({ width: 1280, height: 800 });
  await isolate(context);
  await isolate(referrerPage.context());
  const rail = (target: Page) => target.getByRole("navigation", { name: "Primary" }).first();
  const desktop = async (target: Page, name: string) => {
    await expect(target.getByTestId("goal-shell")).toHaveCount(1);
    await expect(rail(target)).toBeVisible();
    await expect(bottomBar(target)).toBeHidden();
    await expect(topBack(target)).toBeHidden();
    await target.evaluate(() => document.fonts.ready);
    await target.screenshot({ path: info.outputPath(`mobile-v2-app-shell-desktop-${name}-1280x800.png`) });
  };
  await page.goto("/explore");
  await desktop(page, "signed-out-explore");
  await page.goto("/jobs");
  await expect(page.getByTestId("goal-shell")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "skipwait.me home", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("mobile-v2-app-shell-desktop-signed-out-jobs-1280x800.png") });
  await devSignIn(context, "App Shell Desktop Seeker");
  await page.goto("/requests");
  await desktop(page, "seeker-my-referrals");
  await expect(rail(page).getByTestId("goal-give-referral")).toBeVisible();
  await page.goto("/alerts");
  await desktop(page, "seeker-alerts");
  await referrerPage.goto("/queue");
  await desktop(referrerPage, "referrer-queue");
  writeFileSync(info.outputPath("mobile-v2-app-shell-desktop-receipt.json"), JSON.stringify({
    viewport: { width: 1280, height: 800 }, released: RELEASED,
    checked: ["goal shell rail visible", "phone bottom bar hidden", "phone back arrow hidden", "/jobs keeps the website frame"],
  }, null, 2) + "\n");
});
