// MOBILE-install-everyone (D-488): the released phone install bar journeyed against the shared
// MySQL E2E server's built bundle with MOBILE_INSTALL_BAR really on (no transform). On a phone at
// 390x664, 360x780 and 320x568: a signed-out first visit offers nothing before a search shows results; the
// slim bar appears after that search, sits above the tab bar, is at most 44px tall and never covers
// the primary commit; Add calls the saved Android prompt once or opens iPhone Safari's two steps;
// Close keeps it away for 30 days; the phone menu keeps the permanent "Add to home screen" item;
// sign-in never carries the bar. At 1280 nothing is offered and the browser keeps its own offer.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page, TestInfo } from "playwright/test";
import { z } from "zod";
import { adminCompanyListResponseSchema, adminCompanyResponseSchema } from "../shared/companies";
import { expect, test } from "./fixtures";
import { capture } from "./mobileV2Capture";

/** The Find search box: D-506's name, resolved inside the visible search bar (the typeahead is a combobox). */
function searchBox(page: Page) {
  return page.locator('[data-testid="goal-search-input"]:visible').getByRole("combobox", { name: "Job title, company or job link", exact: true }).first();
}

const root = fileURLToPath(new URL("../", import.meta.url));
const RELEASED = "export const MOBILE_INSTALL_BAR = true;";
const ORIGIN = `http://127.0.0.1:${process.env.E2E_PORT || 3100}`;
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const BAR_NAME = "Save SkipWait to your home screen";
const DISMISSED_KEY = "skipwait-install-bar-dismissed-v1";
let companyName = "";

type Marked = Window & { __installPrompts?: number };
test.use({ serviceWorkers: "block", trace: "off" });

test.beforeAll(async ({ request }) => {
  // The released source itself: the switch reads true on disk, exactly once.
  const source = readFileSync(join(root, "client/src/components/install/installSupport.ts"), "utf8");
  expect(source.split(RELEASED).length - 1, `Released switch in installSupport.ts: ${RELEASED}`).toBe(1);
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
  companyName = company.name;
});

async function isolate(context: BrowserContext) {
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    if (route.request().method() !== "GET" && /^\/api\/(?:auth\/|chargebee\/|payments?\/)/.test(url.pathname) && url.pathname !== "/api/auth/passkey/login/options") {
      throw new Error(`Unexpected provider mutation: ${url.pathname}`);
    }
    return route.continue();
  });
}

const barRegion = (page: Page) => page.getByRole("region", { name: BAR_NAME, exact: true });
const installSheet = (page: Page) => page.getByRole("dialog", { name: "Keep SkipWait one tap away", exact: true });
const cookieNotice = (page: Page) => page.getByRole("dialog", { name: /^Cookie (?:choices|notice)$/, exact: true });

async function answerCookieNotice(page: Page): Promise<void> {
  const notice = cookieNotice(page);
  await expect(notice).toBeVisible();
  const choices = notice.getByRole("button", { name: "Essential only", exact: true });
  if (await choices.count()) await choices.click();
  else await notice.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(notice).toHaveCount(0);
}

/** Chromium's install-eligibility event, as an installable phone browser fires it (headless Chromium never does). */
async function offerBrowserInstall(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const marked = window as Marked;
    marked.__installPrompts = 0;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.defineProperties(event, {
      prompt: { value: async () => { marked.__installPrompts = (marked.__installPrompts ?? 0) + 1; } },
      userChoice: { value: Promise.resolve({ outcome: "accepted" }) },
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

/** Two painted frames: anything the page was going to show after the last change is on screen by now. */
async function settled(page: Page) {
  for (let i = 0; i < 2; i += 1) await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function searchForCompany(page: Page) {
  await searchBox(page).fill(companyName);
  await expect(page.locator('[data-testid^="goal-company-"]').first()).toBeVisible();
  await settled(page);
}

/** The bar fits a phone: 44px or less, inside the viewport, above the tab bar and clear of every commit button. */
async function checkBarLayout(page: Page, bar: Locator) {
  // TEMP-DIAG (remove before merge): how many times the gate ran and what it saw.
  const browserState = await page.evaluate(() => ({
    gate: (window as unknown as { __barDiag?: { runs: number; seen: boolean[] } }).__barDiag ?? null,
    chromeReady: (window as unknown as { __chromeReady?: boolean }).__chromeReady ?? null,
    boundaryError: (window as unknown as { __boundaryError?: string }).__boundaryError ?? null,
    installChunks: ((window as unknown as { __installChunks?: string[] }).__installChunks ?? []),
    anchors: document.querySelectorAll("[data-install-bar-anchor]").length,
    goalField: (() => { const node = document.querySelector('[data-testid="goal-search-input"] input, input[aria-label="Job title, company or job link"]') as HTMLInputElement | null; return node ? node.value : null; })(),
    companyRows: document.querySelectorAll('[data-testid^="goal-company-"]').length,
    local: Object.entries(localStorage).map(([key, value]) => `${key}=${value}`),
  }));
  console.log("DIAG " + JSON.stringify({ ...browserState, netInstall: ((page as unknown as { __netInstall?: string[] }).__netInstall ?? []).slice(0, 6) }));
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  expect(box?.height ?? 99, "the bar is at most 44px tall").toBeLessThanOrEqual(44);
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  const viewport = page.viewportSize();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport?.width ?? 0);
  const bottomBarTop = await page.locator("[data-goal-bottom-bar]").evaluate(element => element.getBoundingClientRect().top);
  expect((box?.y ?? 0) + (box?.height ?? 0), "the bar sits above the phone tab bar").toBeLessThanOrEqual(bottomBarTop + 0.5);
  const overlapsCommit = await page.evaluate(() => {
    const barBox = document.querySelector('[data-testid="install-bar"]')?.getBoundingClientRect();
    if (!barBox) return true;
    return Array.from(document.querySelectorAll('[data-g-primary="true"]')).some(element => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && barBox.left < rect.right && barBox.right > rect.left && barBox.top < rect.bottom && barBox.bottom > rect.top;
    });
  });
  expect(overlapsCommit, "the bar never covers a primary commit button").toBe(false);
  const add = bar.getByRole("button", { name: "Add to home screen", exact: true });
  const close = bar.getByRole("button", { name: "Close", exact: true });
  await expect(add).toBeVisible();
  await expect(close).toBeVisible();
  return { add, close };
}

/**
 * The bar is fixed and steps aside while a primary commit sits under it (D-488). At 320x568 the place field
 * (and, after a search, the open suggestions) push "Find your company" into the bar's place at the top of
 * /explore, so there the bar is correctly hidden while it shows where the person actually is, scrolled to
 * the results or returned to their earlier position (issue #2823). capture() always
 * photographs the top of the page, so check the controls at the person's own scroll position (its
 * firstScreen mode), keep a second picture of that position, and return there before the next tap.
 */
async function captureBar(page: Page, info: TestInfo, name: string, controls: Locator[]) {
  const at = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
  await capture(page, info, name, controls, true);
  await page.evaluate(position => window.scrollTo(position.x, position.y), at);
  await settled(page);
  for (const control of controls) await expect(control).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath(`mobile-v2-${name}-in-place.png`), fullPage: false });
}

/**
 * A second visit is eligible at the start, before any search: the bar's anchor is on the page. Whether a reload
 * restores the first visit's scroll position is the browser's choice (main's run did, #2837's did not), so start
 * from the top of /explore. Where a primary commit sits in the bar's place (at 320x568, "Find your company") the
 * bar stays hidden (D-488); it shows once the person scrolls that commit clear (issue #2823).
 */
async function showBarFromTheTop(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await settled(page);
  await expect(page.locator("[data-install-bar-anchor]"), "a second visit is eligible without a search").toHaveCount(1);
  for (let step = 0; step < 5; step += 1) {
    const covered = await page.evaluate(() => {
      const place = document.querySelector("[data-install-bar-anchor]")?.getBoundingClientRect();
      if (!place) return 0;
      const under = Array.from(document.querySelectorAll('[data-g-primary="true"]'))
        .map(element => element.getBoundingClientRect())
        .filter(rect => rect.width > 0 && rect.height > 0 && place.left < rect.right && place.right > rect.left && place.top < rect.bottom && place.bottom > rect.top);
      return under.length ? Math.ceil(Math.max(...under.map(rect => rect.bottom)) - place.top) + 1 : 0;
    });
    if (covered === 0) return;
    await expect(barRegion(page), "the bar steps aside while a primary commit sits in its place").toHaveCount(0);
    await page.evaluate(distance => window.scrollBy(0, distance), covered);
    await settled(page);
  }
  throw new Error("a primary commit still sits in the install bar's place after five scrolls");
}

for (const viewport of [{ width: 390, height: 664 }, { width: 360, height: 780 }, { width: 320, height: 568 }]) {
  test.describe(`phone ${viewport.width}x${viewport.height}, Android Chrome`, () => {
    test.use({ userAgent: ANDROID_CHROME, hasTouch: true, contextOptions: { hasTouch: true, userAgent: ANDROID_CHROME } });

    test("signed out: no bar on the first visit before results, after the first search it sits above the tab bar and Add opens the browser prompt once", async ({ context, page }, info) => {
      test.setTimeout(120_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      await page.evaluate(() => {
      const seen: string[] = [];
      window.addEventListener("vite:preloadError", () => seen.push("vite:preloadError"));
      window.addEventListener("unhandledrejection", event => seen.push(`unhandledrejection: ${String((event as PromiseRejectionEvent).reason).slice(0, 120)}`));
      (window as unknown as { __installChunks?: string[] }).__installChunks = seen;
      const originalFetch = window.fetch;
      window.fetch = async (...args: Parameters<typeof fetch>) => {
        const url = String((args[0] as Request)?.url ?? args[0]);
        if (/InstallBar|install/i.test(url)) seen.push(url.slice(-80));
        return originalFetch(...args);
      };
      new MutationObserver(() => {
        for (const node of Array.from(document.querySelectorAll("script[src]"))) {
          const src = (node as HTMLScriptElement).src;
          if (/install/i.test(src) && !seen.includes(src.slice(-80))) seen.push(src.slice(-80));
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    });
    const netInstall: string[] = [];
    page.on("request", request => { if (/install/i.test(request.url())) netInstall.push(`req ${request.url().split("/").pop()}`); });
    page.on("requestfailed", request => { if (/install/i.test(request.url())) netInstall.push(`failed ${request.url().split("/").pop()} ${request.failure()?.errorText ?? ""}`); });
    (page as unknown as { __netInstall?: string[] }).__netInstall = netInstall;
    await page.goto("/explore");
      await expect(searchBox(page)).toBeVisible();
      expect(await offerBrowserInstall(page), "a phone holds the browser's install offer for later").toBe(true);
      await settled(page);
      await expect(barRegion(page), "never before the first search or second visit").toHaveCount(0);
      await answerCookieNotice(page);
      await settled(page);
      await expect(barRegion(page), "eligibility alone shows nothing on the first visit").toHaveCount(0);
      await searchForCompany(page);
      const bar = barRegion(page);
      const { add, close } = await checkBarLayout(page, bar);
      await captureBar(page, info, `install-everyone-android-search-${viewport.width}`, [add, close]);
      expect(await page.evaluate(() => (window as Marked).__installPrompts), "the browser prompt waits for a deliberate tap").toBe(0);
      await add.click();
      await expect.poll(() => page.evaluate(() => (window as Marked).__installPrompts), "one tap opens the browser's prompt once").toBe(1);
      await expect(bar).toHaveCount(0);
    });

    test("second visit shows the bar at the start, Close keeps it away for 30 days, the phone menu keeps Add to home screen, and sign-in never carries it", async ({ context, page }, info) => {
      test.setTimeout(120_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      await page.goto("/explore");
      await answerCookieNotice(page);
      expect(await offerBrowserInstall(page)).toBe(true);
      await settled(page);
      await expect(barRegion(page)).toHaveCount(0);
      // A new browser session is the second visit: the bar shows at the start without a search.
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await expect(searchBox(page)).toBeVisible();
      expect(await offerBrowserInstall(page)).toBe(true);
      await showBarFromTheTop(page);
      const bar = barRegion(page);
      await expect(bar).toBeVisible();
      const { close } = await checkBarLayout(page, bar);
      await captureBar(page, info, `install-everyone-android-second-visit-${viewport.width}`, [close]);
      await close.click();
      await expect(bar).toHaveCount(0);
      expect(await page.evaluate(key => Number(localStorage.getItem(key)), DISMISSED_KEY), "Close stores the 30-day dismissal").toBeGreaterThan(0);
      // The permanent phone-menu item remains for a person who closed the bar.
      await page.getByRole("button", { name: "More", exact: true }).click();
      const menuItem = page.getByRole("menuitem", { name: "Add to home screen", exact: true });
      await expect(menuItem).toBeVisible();
      await menuItem.click();
      await expect.poll(() => page.evaluate(() => (window as Marked).__installPrompts), "the menu item opens the browser's prompt once").toBe(1);
      // Sign-in and checkout surfaces never carry the bar on an eligible return visit.
      await page.goto("/sign-in");
      expect(await offerBrowserInstall(page)).toBe(true);
      await settled(page);
      await expect(barRegion(page), "never during sign-in").toHaveCount(0);
      await page.goto("/plans");
      expect(await offerBrowserInstall(page)).toBe(true);
      await settled(page);
      await expect(barRegion(page), "never during checkout").toHaveCount(0);
      await page.goto("/explore");
      expect(await offerBrowserInstall(page)).toBe(true);
      await settled(page);
      await expect(barRegion(page), "the 30-day Close keeps it away on every page").toHaveCount(0);
    });
  });

  test.describe(`phone ${viewport.width}x${viewport.height}, iPhone Safari`, () => {
    test.use({ userAgent: IPHONE_SAFARI, hasTouch: true, contextOptions: { hasTouch: true, userAgent: IPHONE_SAFARI } });

    test("signed out: after the first search the bar opens Safari's two steps, Done closes it and no install button is offered", async ({ context, page }, info) => {
      test.setTimeout(120_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      await page.goto("/explore");
      await expect(searchBox(page)).toBeVisible();
      await answerCookieNotice(page);
      await settled(page);
      await expect(barRegion(page)).toHaveCount(0);
      await searchForCompany(page);
      const bar = barRegion(page);
      const { add } = await checkBarLayout(page, bar);
      await captureBar(page, info, `install-everyone-ios-bar-${viewport.width}`, [add]);
      await add.click();
      await expect(bar).toHaveCount(0);
      const sheet = installSheet(page);
      await expect(sheet).toBeVisible();
      const steps = sheet.getByRole("listitem");
      await expect(steps).toHaveCount(2);
      await expect(steps.nth(0)).toHaveText("Tap Share in Safari’s toolbar.");
      await expect(steps.nth(1)).toHaveText("Choose Add to Home Screen, then Add.");
      await expect(sheet.getByRole("button", { name: "Add to home screen", exact: true }), "Safari has no prompt to open").toHaveCount(0);
      const done = sheet.getByRole("button", { name: "Done", exact: true });
      await capture(page, info, `install-everyone-ios-steps-${viewport.width}`, [done]);
      await done.click();
      await expect(sheet).toHaveCount(0);
      await expect(barRegion(page), "the bar does not return after the steps").toHaveCount(0);
    });
  });
}

test("desktop 1280x800: a search that shows results offers no bar and the browser keeps its own install offer", async ({ context, page }, info) => {
  test.setTimeout(120_000);
  context.setDefaultNavigationTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await isolate(context);
  await page.goto("/explore");
  await answerCookieNotice(page);
  expect(await offerBrowserInstall(page), "desktop leaves the browser's install offer alone").toBe(false);
  await searchForCompany(page);
  await settled(page);
  await expect(barRegion(page)).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), DISMISSED_KEY), "nothing was offered, so nothing was dismissed").toBeNull();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath("mobile-v2-install-everyone-desktop-1280x800.png") });
  writeFileSync(info.outputPath("mobile-v2-install-everyone-desktop-receipt.json"), JSON.stringify({
    viewport: { width: 1280, height: 800 }, released: RELEASED,
    checked: ["signed-out search that shows results", "no install bar", "beforeinstallprompt not prevented", "no remembered dismissal"],
  }, null, 2) + "\n");
});
