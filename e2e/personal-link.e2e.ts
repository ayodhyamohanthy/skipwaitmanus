// Journey 1 (P0-ask-link-signin, Oct 22 regression): a referrer's personal link
// survives sign-in. A signed-out seeker opens the link, writes the request on
// the composer it leads to, presses Send, signs in, and the request that is
// finally sent still names the referrer's link (fastTrackCode).
import { attachResume, expectCreated, expect, isAskPost, REASONS, REFERRER_COMPANY, routeSignInThroughDevPlane, sendAsk, test, writeAsk } from "./fixtures";
import { settleConsent } from "./consent";

test("a personal link survives sign-in", async ({ referrerPage, context, page }) => {
  // The referrer's own personal link, as their link screen hands it out.
  const linkResponse = await referrerPage.request.get("/api/referrer-fast-track/me");
  expect(linkResponse.ok()).toBeTruthy();
  const { link } = await linkResponse.json() as { link: { linkCode: string; companyDomain: string; url: string } };
  expect(link.companyDomain).toBe(REFERRER_COMPANY);
  const linkPath = new URL(link.url).pathname;

  // Signed out, the link opens on the referrer's company.
  await page.goto(linkPath);
  await settleConsent(page);
  // D-421: the released inbox-link headline; a fresh link has a generated alias, so no screen name shows.
  await expect(page.getByRole("heading", { name: `Ask a verified employee at ${REFERRER_COMPANY}.` })).toBeVisible();

  // The composer for that link, still signed out: write the request and press Send.
  const asks: string[] = [];
  page.on("request", request => { if (isAskPost(request)) asks.push(request.postData() ?? ""); });
  const signIn = await routeSignInThroughDevPlane(context);
  const composer = `/ask?fast=${encodeURIComponent(link.linkCode)}`;
  await page.goto(composer);
  const jobLink = await writeAsk(page);
  // FIX-e2e-personal-link-flake (#5358): Send starts sign-in only with the link in the field; a link lost first
  // (#5168, D-1230) made the composer answer "Add the official job link first." and left a 15 s null wait below.
  await expect(page.getByLabel("Job link"), "the job link is still in the field when Send is pressed (#5168, D-1230)").toHaveValue(jobLink);
  await page.getByRole("button", { name: "Sign in and send" }).click();

  // Sign-in on the dev plane brings the seeker back to the same composer.
  await expect.poll(() => signIn.returnTo()).toBe(composer);
  await expect(page).toHaveURL(composer);
  expect(asks, "nothing is sent before sign-in").toHaveLength(0);
  await expect(page.getByLabel("Job link")).toHaveValue(jobLink);
  await expect(page.getByPlaceholder(/One result/)).toHaveValue(REASONS[0]);

  await attachResume(page);
  const { body, status } = await sendAsk(page);
  expect(body.fastTrackCode, "the request still names the referrer's personal link").toBe(link.linkCode);
  expect(body.targetRoleUrl).toBe(jobLink);
  expectCreated(status);
  await expect(page.getByText(`Referral request sent to ${REFERRER_COMPANY}.`)).toBeVisible();
});

// ASK-signin-label (30 Dec 2026): a deep link carries a company and not a job, so the job-link field is
// empty on arrival. The primary reads "Sign in and send", and pressing it has to sign the person in - it
// used to run the form validation first and answer the promise of sign-in with "Add the official job link
// first." and no request at all. Same journey as above, opposite order: press first, fill after the round
// trip. This is the case every unit test in askSignIn.test.tsx missed by filling the link before pressing.
test("the sign-in press signs in before the ask is complete", async ({ referrerPage, context, page }) => {
  const linkResponse = await referrerPage.request.get("/api/referrer-fast-track/me");
  expect(linkResponse.ok()).toBeTruthy();
  const { link } = await linkResponse.json() as { link: { linkCode: string } };

  const asks: string[] = [];
  page.on("request", request => { if (isAskPost(request)) asks.push(request.postData() ?? ""); });
  const signIn = await routeSignInThroughDevPlane(context);
  const composer = `/ask?fast=${encodeURIComponent(link.linkCode)}`;
  await page.goto(composer);
  await expect(page.getByLabel("Job link")).toHaveValue("");

  await page.getByRole("button", { name: "Sign in and send" }).click();

  // The button did what it said: a sign-in started, and it returns to this same sheet.
  await expect.poll(() => signIn.returnTo()).toBe(composer);
  await expect(page).toHaveURL(composer);
  expect(asks, "nothing is sent before sign-in").toHaveLength(0);

  // Signed in, on the same sheet: the missing link is the field's own error, and still nothing is posted.
  await page.getByRole("button", { name: "Send referral request" }).click();
  await expect(page.getByText(/Add the official job link first/).first()).toBeVisible();
  expect(asks, "nothing is sent with no job link").toHaveLength(0);
});
