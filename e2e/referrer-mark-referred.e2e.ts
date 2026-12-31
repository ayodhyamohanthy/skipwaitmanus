// REFER-mark-referred-phone (#5484, D-1260): the referrer accepts a request on the
// conversation page and marks it Referred from there. On a phone the after-success
// install sheet (D-486) opens over the accepted conversation and makes the page behind
// it aria-hidden, so a role query cannot see "Mark as referred" until the sheet is
// dismissed the way a person dismisses it. These journeys pin the next step after
// Accept on desktop and at 384 px, and the sheet-then-next-step order on the phone.
import type { BrowserContext, Page } from "playwright/test";
import { z } from "zod";
import { attachResume, devSignIn, dismissBothRolesPromptIfShown, expect, expectCreated, REFERRER_COMPANY, sendAsk, test, writeAsk } from "./fixtures";

const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const PHONE = { width: 384, height: 692 };

type Marked = Window & { __installPrompts?: number };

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

const installSheet = (page: Page) => page.getByRole("dialog", { name: "Keep SkipWait one tap away", exact: true });
const cookieNotice = (page: Page) => page.getByRole("dialog", { name: /^Cookie (?:choices|notice)$/, exact: true });

/** Dismiss the cookie notice with whichever control this build shows. */
async function answerCookieNotice(page: Page): Promise<void> {
  const notice = cookieNotice(page);
  await expect(notice).toBeVisible();
  const choices = notice.getByRole("button", { name: "Essential only", exact: true });
  if (await choices.count()) await choices.click();
  else await notice.getByRole("button", { name: "Got it", exact: true }).click();
  await expect(notice).toHaveCount(0);
}

/** A fresh seeker sends one ask to acme.example from /ask; returns its id. */
async function seekerSendsAsk(context: BrowserContext): Promise<number> {
  await devSignIn(context, "Mark Referred Candidate");
  const page = await context.newPage();
  await page.goto("/ask");
  await writeAsk(page);
  await attachResume(page);
  const answered = page.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === "/api/company-referrals");
  const { status } = await sendAsk(page);
  expectCreated(status);
  const requestId = z.object({ requestId: z.number().int().positive() }).parse(await (await answered).json()).requestId;
  await expect(page.getByText(`Referral request sent to ${REFERRER_COMPANY}.`)).toBeVisible();
  await dismissBothRolesPromptIfShown(page);
  await page.close();
  return requestId;
}

/** Opens the request from the referrer's Inbox on the conversation page. */
async function openConversationFromInbox(referrerPage: Page, requestId: number): Promise<void> {
  await referrerPage.goto("/inbox");
  const row = referrerPage.locator(`a[href="/conversation/${requestId}?from=inbox"]`).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(referrerPage).toHaveURL(new RegExp(`/conversation/${requestId}\\?from=inbox$`));
}

/** Accepts the request on the conversation page; resolves once the server answered 200. */
async function acceptOnConversation(referrerPage: Page, requestId: number): Promise<void> {
  const accept = referrerPage.getByRole("button", { name: "Accept & connect", exact: true });
  await expect(accept).toBeVisible();
  await expect(accept).not.toHaveAttribute("aria-disabled", "true");
  const decision = referrerPage.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === `/api/company-referrals/${requestId}/one-click-review`);
  await accept.click();
  const step = referrerPage.getByRole("group", { name: "Accept this request" });
  await expect(step).toBeVisible();
  await step.getByRole("radio", { name: "I know their work" }).check();
  await step.getByRole("checkbox").check();
  await step.getByRole("button", { name: "Accept", exact: true }).click();
  expect((await decision).status()).toBe(200);
}

/** Clicks "Mark as referred", confirms with a portal reference, and waits for the request to read Referred. */
async function markReferred(referrerPage: Page, requestId: number, reference: string): Promise<void> {
  const mark = referrerPage.getByRole("button", { name: "Mark as referred", exact: true });
  await expect(mark).toBeVisible();
  await expect(mark).not.toHaveAttribute("aria-disabled", "true");
  await mark.click();
  const group = referrerPage.getByRole("group", { name: "Mark as referred" });
  await expect(group).toBeVisible();
  await group.getByLabel("Reference ID or referral confirmation (optional)").fill(reference);
  const progress = referrerPage.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === `/api/company-referrals/${requestId}/progress`);
  await group.getByRole("button", { name: "Confirm", exact: true }).click();
  expect((await progress).status()).toBe(200);
  await expect(referrerPage.getByRole("heading", { name: "You referred this person.", exact: true })).toBeVisible();
  await expect(referrerPage.getByText(/Referred\. Reference ID/)).toBeVisible();
}

test("desktop: accept on the conversation page, then mark it referred", async ({ newContext, referrerPage }) => {
  test.setTimeout(120_000);
  const seeker = await newContext();
  const requestId = await seekerSendsAsk(seeker);
  await referrerPage.setViewportSize({ width: 1280, height: 800 });
  await openConversationFromInbox(referrerPage, requestId);
  await acceptOnConversation(referrerPage, requestId);
  await expect(referrerPage.getByRole("heading", { name: "Submit through your company.", exact: true })).toBeVisible();
  await markReferred(referrerPage, requestId, "TC-4410");
});

test.describe("phone 384x692, Android Chrome", () => {
  test.use({ userAgent: ANDROID_CHROME, hasTouch: true, contextOptions: { hasTouch: true, userAgent: ANDROID_CHROME } });

  test("phone: the after-success install sheet opens over the accepted conversation; dismissing it leaves Mark as referred visible and operable", async ({ newContext, referrerPage }) => {
    test.setTimeout(150_000);
    const seeker = await newContext();
    const requestId = await seekerSendsAsk(seeker);
    await referrerPage.setViewportSize(PHONE);
    await referrerPage.goto("/inbox");
    await answerCookieNotice(referrerPage);
    // A phone holds the browser's install offer for later; the offer is lost on a full reload, so it is taken here
    // and the conversation opens by the inbox row's own link (an in-app navigation).
    expect(await offerBrowserInstall(referrerPage), "a phone holds the browser's install offer for later").toBe(true);
    const row = referrerPage.locator(`a[href="/conversation/${requestId}?from=inbox"]`).first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(referrerPage).toHaveURL(new RegExp(`/conversation/${requestId}\\?from=inbox$`));
    await acceptOnConversation(referrerPage, requestId);
    // D-486: the after-success install sheet opens over the accepted conversation and makes the page behind it
    // aria-hidden. The button is in the DOM, but the role query cannot see it while the sheet is open: this is the
    // #5484 shape the Galaxy S23 runs hit.
    await expect(installSheet(referrerPage)).toBeVisible();
    await expect(referrerPage.locator("button", { hasText: "Mark as referred" })).toHaveCount(1);
    await expect(referrerPage.getByRole("button", { name: "Mark as referred", exact: true })).toHaveCount(0);
    await expect(referrerPage.getByRole("heading", { name: "Submit through your company.", exact: true })).toHaveCount(0);
    await installSheet(referrerPage).getByRole("button", { name: "Not now", exact: true }).click();
    await expect(installSheet(referrerPage)).toHaveCount(0);
    await expect(referrerPage.getByRole("heading", { name: "Submit through your company.", exact: true })).toBeVisible();
    await markReferred(referrerPage, requestId, "TC-4411");
  });
});
