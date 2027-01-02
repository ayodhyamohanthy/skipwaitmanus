// MOBILE-install-release (D-459): the released install prompt, journeyed against the shared MySQL E2E server's built
// bundle with MOBILE_INSTALL_PROMPT really on (no transform). On a phone at 390x664, 360x780 and 320x568, a confirmed success
// (a seeker's request sent, a referrer's acceptance) offers SkipWait once. Android gets the browser's own install
// prompt and iPhone Safari gets the two steps. The offer waits for any open dialog (the request drawer, the cookie
// notice) and never comes back after an answer. At 1280 nothing is offered and the browser keeps its own install offer.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page } from "playwright/test";
import { z } from "zod";
import { adminCompanyListResponseSchema, adminCompanyResponseSchema } from "../shared/companies";
import { devSignIn, dismissBothRolesPromptIfShown, expect, expectCreated, REASONS, resumePdfBuffer, sendAsk, test } from "./fixtures";
import { capture } from "./mobileV2Capture";

/** The Find search box: D-506's name, resolved inside the visible search bar (the typeahead is a combobox). */
function searchBox(page: Page) {
  return page.locator('[data-testid="goal-search-input"]:visible').getByRole("combobox", { name: "Job title, company or job link", exact: true }).first();
}

const root = fileURLToPath(new URL("../", import.meta.url));
const RELEASED = "export const MOBILE_INSTALL_PROMPT = true;";
// GATE-origin-follows-base (1 Jan 2027): the gate runs the journeys through a proxy and passes that proxy as
// E2E_BASE_URL, so the page's origin is the proxy's, not the container's port. Pinning the container port here made
// this file's isolate() abort every request as blockedbyclient - ten failures in run 53083851124 that measured this
// constant rather than the site. The order matches e2e/playwright.config.ts: the external base first, then the port.
const ORIGIN = process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3100}`;
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const IPHONE_SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const OFFERED_KEY = "skipwait-install-offered-v1";
let slug = "";
let companyName = "";

type Marked = Window & { __installPrompts?: number };
// No signed-in traces are kept, as in the other mobile release journeys.
test.use({ serviceWorkers: "block", trace: "off" });

test.beforeAll(async ({ request }) => {
  // The released source itself: the switch reads true on disk, exactly once.
  const source = readFileSync(join(root, "client/src/components/install/installFlags.ts"), "utf8");
  expect(source.split(RELEASED).length - 1, `Released switch in installFlags.ts: ${RELEASED}`).toBe(1);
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

const installSheet = (page: Page) => page.getByRole("dialog", { name: "Keep SkipWait one tap away", exact: true });
// D-490 A5: with a Clarity project id the notice offers two choices; without one it only says
// essential cookies and offers "Got it". CI builds have no Clarity id, so the journey accepts either.
const cookieNotice = (page: Page) => page.getByRole("dialog", { name: /^Cookie (?:choices|notice)$/, exact: true });

/** Dismiss the cookie notice with whichever control this build shows. */
async function answerCookieNotice(page: Page): Promise<void> {
  const notice = cookieNotice(page);
  await expect(notice).toBeVisible();
  const choices = notice.getByRole("button", { name: "Essential only", exact: true });
  if (await choices.count()) await choices.click();
  else await notice.getByRole("button", { name: "Got it", exact: true }).click();
}

/**
 * Chromium's install-eligibility event, as an installable phone browser fires it (headless Chromium never does).
 * Returns whether the page held it for later: a phone does, a desktop leaves the browser's own install offer alone.
 */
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

/** The sheet on a phone: it fits, its controls are finger-sized, and the keyboard is inside it. */
async function phoneSheet(page: Page, info: Parameters<typeof capture>[1], name: string, controls: Locator[]) {
  const sheet = installSheet(page);
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Add SkipWait to your home screen to return to your referrals.", { exact: true })).toBeVisible();
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box?.height ?? 0, "a finger-sized control").toBeGreaterThanOrEqual(44);
  }
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), "keyboard focus moves into the sheet").toBe(true);
  await capture(page, info, name, controls);
}

/** A second confirmed success on the same browser: the offer never comes back. */
async function neverAgain(page: Page) {
  await page.reload();
  await expect(page.locator("#root")).not.toBeEmpty();
  await offerBrowserInstall(page);
  await page.evaluate(() => window.dispatchEvent(new Event("skipwait:install-success")));
  await settled(page);
  await expect(installSheet(page)).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), OFFERED_KEY)).toBe("shown");
}

/** A signed-in seeker sends one request to the seeded company from Find's company drawer; returns its id. */
async function sendRequestFromFind(context: BrowserContext, page: Page, marker: string): Promise<number> {
  const jobLink = `https://careers.acme.example/jobs/${marker}-product-designer`;
  await context.route("**/api/job-link/preview", route => route.fulfill({ json: {
    canonicalUrl: jobLink, status: "fresh", employerConfidence: "verified", companyDomain: "acme.example", companyName,
  } }));
  await searchBox(page).fill(companyName);
  const find = page.getByTestId("search-dual-bar").getByRole("button", { name: "Search", exact: true });
  await expect(find).not.toHaveAttribute("aria-disabled", "true");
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
  // The request drawer is still open, so the offer waits behind it.
  await settled(page);
  await expect(installSheet(page)).toHaveCount(0);
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  return requestId;
}

for (const viewport of [{ width: 390, height: 664 }, { width: 360, height: 780 }, { width: 320, height: 568 }]) {
  test.describe(`phone ${viewport.width}x${viewport.height}, Android Chrome`, () => {
    test.use({ userAgent: ANDROID_CHROME, hasTouch: true, contextOptions: { hasTouch: true, userAgent: ANDROID_CHROME } });

    test("seeker: request sent, the cookie answer first, then the browser's own install prompt once", async ({ context, page }, info) => {
      test.setTimeout(120_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      let requestId: number | undefined;
      const marker = `install-android-${viewport.width}-${Date.now()}`;
      try {
        await devSignIn(context, "Install Seeker");
        await page.goto("/explore");
        await expect(searchBox(page)).toBeVisible();
        expect(await offerBrowserInstall(page), "a phone holds the browser's install offer for later").toBe(true);
        await settled(page);
        // Never on a first visit: eligibility alone shows nothing.
        await expect(installSheet(page)).toHaveCount(0);
        await expect(cookieNotice(page)).toBeVisible();
        requestId = await sendRequestFromFind(context, page, marker);
        // The cookie notice is still unanswered: nothing stacks on it.
        await settled(page);
        await expect(installSheet(page)).toHaveCount(0);
        await capture(page, info, `install-release-android-waits-${viewport.width}`);
        await answerCookieNotice(page);
        const add = installSheet(page).getByRole("button", { name: "Add to home screen", exact: true });
        const later = installSheet(page).getByRole("button", { name: "Not now", exact: true });
        await phoneSheet(page, info, `install-release-android-${viewport.width}`, [add, later]);
        await expect(installSheet(page).getByText("Your browser will ask you to confirm.", { exact: true })).toBeVisible();
        expect(await page.evaluate(() => (window as Marked).__installPrompts), "the browser prompt waits for a deliberate tap").toBe(0);
        await add.click();
        await expect.poll(() => page.evaluate(() => (window as Marked).__installPrompts), "one tap opens the browser's prompt once").toBe(1);
        await expect(installSheet(page)).toHaveCount(0);
        await neverAgain(page);
      } finally {
        if (requestId !== undefined) {
          const result = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
          expect(result.status(), "Withdraw only this test's own request").toBe(200);
        }
      }
    });

    test("referrer: accepting a request offers the install once, over the conversation", async ({ context, page, referrerPage }, info) => {
      test.setTimeout(150_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await referrerPage.setViewportSize(viewport);
      await isolate(context);
      await isolate(referrerPage.context());
      let requestId: number | undefined;
      let accepted = false;
      const marker = `install-referrer-${viewport.width}-${Date.now()}`;
      try {
        await devSignIn(context, "Install Candidate");
        await page.goto("/explore");
        await answerCookieNotice(page);
        requestId = await sendRequestFromFind(context, page, marker);

        await referrerPage.goto(`/queue?request=${requestId}`);
        // CONSENT-shell-mount: the cookie notice is mounted above every route now, so the referrer's first visit
        // opens it on /queue; answer it first as a visitor does, before the queue interaction.
        await answerCookieNotice(referrerPage);
        const detail = referrerPage.getByRole("region", { name: "Request detail" });
        await expect(detail.getByText(new RegExp(marker)).first()).toBeVisible();
        expect(await offerBrowserInstall(referrerPage), "a phone holds the browser's install offer for later").toBe(true);
        await settled(referrerPage);
        await expect(installSheet(referrerPage)).toHaveCount(0);
        const accept = detail.getByRole("button", { name: "Accept & connect", exact: true });
        await expect(accept).not.toHaveAttribute("aria-disabled", "true");
        const decision = referrerPage.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === `/api/company-referrals/${requestId}/one-click-review`);
        await accept.click();
        const acceptStep = detail.getByRole("group", { name: "Accept this request" });
        await expect(acceptStep).toBeVisible();
        const attestation = acceptStep.getByRole("checkbox");
        await expect(attestation).not.toBeChecked();
        // The install offer waits while the confirmation and attestation are pending.
        await settled(referrerPage);
        await expect(installSheet(referrerPage)).toHaveCount(0);
        // REFER-honest-vouch: the referrer answers how they know the person; neither answer is preselected.
        await acceptStep.getByRole("radio", { name: "I know their work" }).check();
        await attestation.check();
        await settled(referrerPage);
        await expect(installSheet(referrerPage)).toHaveCount(0);
        await acceptStep.getByRole("button", { name: "Accept", exact: true }).click();
        expect((await decision).status()).toBe(200);
        accepted = true;
        await expect(referrerPage).toHaveURL(new RegExp(`/conversation/${requestId}$`));
        const add = installSheet(referrerPage).getByRole("button", { name: "Add to home screen", exact: true });
        const later = installSheet(referrerPage).getByRole("button", { name: "Not now", exact: true });
        await phoneSheet(referrerPage, info, `install-release-referrer-${viewport.width}`, [add, later]);
        await later.click();
        await expect(installSheet(referrerPage)).toHaveCount(0);
        expect(await referrerPage.evaluate(() => (window as Marked).__installPrompts), "Not now never opens the browser prompt").toBe(0);
        // The conversation is still there, untouched, after the answer.
        await expect(referrerPage.getByRole("region", { name: "The referral request" }).getByText("Install Candidate", { exact: true })).toBeVisible();
        await neverAgain(referrerPage);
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

  test.describe(`phone ${viewport.width}x${viewport.height}, iPhone Safari`, () => {
    test.use({ userAgent: IPHONE_SAFARI, hasTouch: true, contextOptions: { hasTouch: true, userAgent: IPHONE_SAFARI } });

    test("seeker: request sent, then the two Safari steps, dismissed with Escape, never again", async ({ context, page }, info) => {
      test.setTimeout(120_000);
      context.setDefaultNavigationTimeout(60_000);
      await page.setViewportSize(viewport);
      await isolate(context);
      let requestId: number | undefined;
      const marker = `install-ios-${viewport.width}-${Date.now()}`;
      try {
        await devSignIn(context, "Install iPhone Seeker");
        await page.goto("/explore");
        await answerCookieNotice(page);
        await settled(page);
        await expect(installSheet(page)).toHaveCount(0);
        requestId = await sendRequestFromFind(context, page, marker);
        const done = installSheet(page).getByRole("button", { name: "Done", exact: true });
        await phoneSheet(page, info, `install-release-ios-${viewport.width}`, [done]);
        const steps = installSheet(page).getByRole("listitem");
        await expect(steps).toHaveCount(2);
        await expect(steps.nth(0)).toHaveText("Tap Share in Safari’s toolbar.");
        await expect(steps.nth(1)).toHaveText("Choose Add to Home Screen, then Add.");
        // Safari has no install prompt to open: the sheet never offers a button that would do nothing.
        await expect(installSheet(page).getByRole("button", { name: "Add to home screen", exact: true })).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(installSheet(page)).toHaveCount(0);
        await neverAgain(page);
      } finally {
        if (requestId !== undefined) {
          const result = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
          expect(result.status(), "Withdraw only this test's own request").toBe(200);
        }
      }
    });
  });
}

test("desktop 1280x800: a request sent offers nothing, and the browser keeps its own install offer", async ({ context, page }, info) => {
  test.setTimeout(120_000);
  context.setDefaultNavigationTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await isolate(context);
  let requestId: number | undefined;
  const marker = `install-desktop-${Date.now()}`;
  try {
    await devSignIn(context, "Install Desktop Seeker");
    await page.goto("/explore");
    await answerCookieNotice(page);
    expect(await offerBrowserInstall(page), "desktop leaves the browser's install offer alone").toBe(false);
    requestId = await sendRequestFromFind(context, page, marker);
    await settled(page);
    await expect(installSheet(page)).toHaveCount(0);
    expect(await page.evaluate(key => localStorage.getItem(key), OFFERED_KEY), "nothing was offered, so nothing is remembered").toBeNull();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("mobile-v2-install-release-desktop-1280x800.png") });
    writeFileSync(info.outputPath("mobile-v2-install-release-desktop-receipt.json"), JSON.stringify({
      viewport: { width: 1280, height: 800 }, released: RELEASED,
      checked: ["request sent through the real composer", "no install sheet", "beforeinstallprompt not prevented", "no remembered offer"],
    }, null, 2) + "\n");
  } finally {
    if (requestId !== undefined) {
      const result = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
      expect(result.status(), "Withdraw only this test's own request").toBe(200);
    }
  }
});
