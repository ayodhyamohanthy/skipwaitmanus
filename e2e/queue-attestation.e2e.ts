// Journey 2 (P1-queue-attestation, Oct 22 regression): on /queue a verified
// referrer sees the official-process attestation before deciding; Accept posts
// ethicsConfirmed: true and Pass never does.
// FIRSTVISIT-accept-confirm (Dec 9): accepting is two steps. The A key and the
// button open the accept step; only its own Accept, after the official-process
// line is ticked, posts the decision.
import type { Page, Request } from "playwright/test";
import { PASS_REASON_OPTIONS } from "../shared/passReasons";
import { expect, REFERRER_COMPANY, seekerSendsAcmeAsk, test } from "./fixtures";
import { settleConsent } from "./consent";

const ATTESTATION = `By accepting, you confirm you'll refer only through ${REFERRER_COMPANY}'s official process.`;
const isDecision = (request: Request) => request.method() === "POST" && /\/api\/company-referrals\/\d+\/one-click-review$/.test(new URL(request.url()).pathname);

async function openFirstNewAsk(page: Page) {
  await page.goto("/queue");
  await settleConsent(page);
  const row = page.getByRole("listitem").filter({ hasText: "New" }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByText(ATTESTATION, { exact: true })).toBeVisible();
}

test("the attestation is shown before Accept", async ({ newContext, referrerPage }) => {
  // Two asks to the referrer's company from two seekers: one to pass, one to accept.
  await seekerSendsAcmeAsk(await newContext());
  await seekerSendsAcmeAsk(await newContext());
  const page = referrerPage;

  // Pass first: its decision never carries the attestation.
  await openFirstNewAsk(page);
  const pass = page.waitForRequest(isDecision);
  // Registered before the decision so the waiter cannot miss the refresh it is waiting for.
  const refreshed = page.waitForResponse(response => response.request().method() === "GET" && response.url().includes("/api/company-referrals/inbox"));
  await page.getByRole("button", { name: "Pass privately" }).click();
  // Each reason is a plain button that posts at once (MyCompanyInbox.tsx, the
  // "Pass reason" list): no confirm step, so the first reason is the decision.
  const reasons = page.getByRole("group", { name: "Pass reason" });
  await expect(reasons).toBeVisible();
  await reasons.getByRole("button", { name: PASS_REASON_OPTIONS[0].label }).click();
  const passBody = JSON.parse((await pass).postData() ?? "{}") as Record<string, unknown>;
  expect(passBody.decision).toBe("declined");
  expect(passBody).not.toHaveProperty("ethicsConfirmed");
  // The list is briefly stale after a decision, so the second open waits for the inbox refresh that removes the
  // passed row: clicking it again would select a request that is no longer previewable.
  await refreshed;

  // Accept: the attestation was on screen. Neither the A key nor the button decides anything:
  // each opens the accept step, whose own Accept waits for the official-process line.
  await openFirstNewAsk(page);
  const opener = page.getByRole("button", { name: "Accept & connect" });
  await expect(opener).not.toHaveAttribute("aria-disabled", "true");
  let decisions = 0;
  const countDecision = (request: Request) => { if (isDecision(request)) decisions += 1; };
  page.on("request", countDecision);
  const step = page.getByRole("group", { name: "Accept this request" });
  await page.keyboard.press("a");
  await expect(step).toBeVisible();
  await page.keyboard.press("a");
  await page.keyboard.press("Escape");
  await expect(step).toBeHidden();
  await opener.click();
  await expect(step).toBeVisible();
  await expect(step.getByRole("button", { name: "Accept", exact: true })).toHaveAttribute("aria-disabled", "true");
  // REFER-honest-vouch: the form's question opens unanswered, and the tick alone does not enable Accept.
  const vouch = step.getByRole("group", { name: "How do you know this person?" });
  await expect(vouch.getByRole("radio", { name: "I know their work" })).not.toBeChecked();
  await expect(vouch.getByRole("radio", { name: "Profile match: I haven’t worked with them" })).not.toBeChecked();
  await step.getByRole("checkbox").check();
  await expect(step.getByRole("button", { name: "Accept", exact: true })).toHaveAttribute("aria-disabled", "true");
  expect(decisions).toBe(0);
  await expect(page).toHaveURL(/\/queue/);
  page.off("request", countDecision);
  const accept = page.waitForRequest(isDecision);
  await vouch.getByRole("radio", { name: "Profile match: I haven’t worked with them" }).check();
  await step.getByRole("button", { name: "Accept", exact: true }).click();
  const acceptBody = JSON.parse((await accept).postData() ?? "{}") as Record<string, unknown>;
  expect(acceptBody).toMatchObject({ decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
  await expect(page).toHaveURL(/\/conversation\/\d+/);
});
