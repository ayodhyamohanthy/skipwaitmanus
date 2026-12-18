import { fileURLToPath } from "node:url";
import type { Page, Response } from "playwright/test";
import { z } from "zod";
import { expect, REFERRER_COMPANY, test } from "../../../../e2e/fixtures";
import { APPEAL_WINDOW_MS, moderationAppealPreviewSchema } from "../../../../shared/appeals";
import { askInviteLandingSchema, ASK_INVITE_STATE_COPY } from "../../../../shared/askInvites";
import { LINK_LANDING_PRIVACY_LINE, publicReferralLinkSchema } from "../../../../shared/requestInboxLink";
import { enter, localOnly, matches, offlineMessage, report, retryRead, screen, tabTo } from "./measure";
import { decisions, origin, personalLink, pitch, reason, requestInvite, role, shareCard, statement } from "./sandbox";

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const start = "Start your referral request";

async function atStart(page: Page, params: URLSearchParams) {
  await expect(heading(page, "Paste the job link.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Target Role URL" })).toBeVisible();
  expect(matches(page, "/start", params), "only the issued handoff parameters").toBe(true);
}

async function fallback(page: Page) {
  const tabs = await enter(page, link(page, "Start a referral request"));
  await atStart(page, new URLSearchParams());
  return tabs;
}

test.beforeEach(async ({ page, baseURL }) => {
  expect(baseURL === origin).toBe(true);
  await localOnly(page);
});

for (const width of [1280, 390]) test.describe(`recipient at ${width}`, () => {
  const phone = width === 390;
  const viewport = { width, height: phone ? 844 : 900 };
  test.use({ viewport, hasTouch: phone, isMobile: phone, locale: phone ? "en-IN" : "en-US", timezoneId: phone ? "Asia/Kolkata" : "UTC" });

  for (const kind of ["fast", "refer"] as const) test(`${kind} ${width}`, async ({ page, referrerPage }) => {
    const owner = await personalLink(referrerPage);
    try {
      const { linkCode, vanityAlias, url, vanityUrl } = owner.link;
      const code = kind === "fast";
      const path = new URL(code ? url : vanityUrl).pathname;
      expect(path === (code ? `/fast/${linkCode}` : `/refer/acme/${vanityAlias}`)).toBe(true);
      const api = `/api/referrer-fast-track/${code ? linkCode : `vanity/acme/${vanityAlias}`}`;
      const primary = button(page, start);
      const fresh = await screen(page, path, kind, "fresh", primary, { api, status: 200, check: async response => {
        const result = z.strictObject({ link: publicReferralLinkSchema }).parse(await response.json());
        expect(result.link.companyDomain === REFERRER_COMPANY && result.link.screenName === null).toBe(true);
      } });
      await expect(heading(page, `Ask a verified employee at ${REFERRER_COMPANY}.`)).toBeVisible();
      await expect(page.getByText(LINK_LANDING_PRIVACY_LINE)).toBeVisible();
      await expect(page.getByText(/does not bypass .* or guarantee a referral/)).toBeVisible();
      const tabs = await enter(page, primary);
      await atStart(page, code ? new URLSearchParams({ fast: linkCode }) : new URLSearchParams({ referCompany: "acme", referAlias: vanityAlias }));
      await expect(page.getByText("Private referral path", { exact: true })).toBeVisible();
      const offline = await retryRead(page, path, api, primary);
      await owner.pause();
      const paused = await screen(page, path, kind, "paused", heading(page, "This private link isn’t available."), { api, status: 404 });
      await expect(page.getByRole("alert")).toContainText("no longer active");
      await report(kind, width, [fresh, paused], { tabs, offline, destination: "private-start", fallbackTabs: await fallback(page) });
    } finally { await owner.cleanup(); }
  });

  test(`r ${width}`, async ({ page, newContext, referrerPage }) => {
    const invite = await requestInvite(await newContext());
    const path = new URL(invite.url).pathname;
    expect(path === `/r/${invite.token}`).toBe(true);
    const api = `/api/ask-invites/${invite.token}`;
    const read = (verified: boolean, revoked = false) => ({ api, status: 200, check: async (response: Response) => {
      const { invite: view } = z.strictObject({ invite: askInviteLandingSchema.strict() }).parse(await response.json());
      expect(view.state).toBe(revoked ? "revoked" : "open");
      expect(view.note === (verified ? pitch : null) && view.lockedFileCount === (verified ? 0 : null)).toBe(true);
    } });
    const primary = link(page, "Use your company email");
    const fresh = await screen(page, path, "r", "fresh", primary, read(false));
    await expect(heading(page, role)).toBeVisible();
    await expect(page.getByText(`Sign in with a verified work email at ${REFERRER_COMPANY} to take this referral request.`)).toBeVisible();
    await expect(heading(page, "Why this role")).toHaveCount(0);
    const tabs = await enter(page, primary);
    await expect(page.getByRole("textbox", { name: /^(Work|Company) email/i })).toBeVisible();
    expect(matches(page, "/sign-in", new URLSearchParams({ intent: "referrer", returnTo: path }))).toBe(true);
    await localOnly(referrerPage);
    await referrerPage.setViewportSize(viewport);
    const take = button(referrerPage, "Take this referral request");
    const verified = await screen(referrerPage, path, "r", "verified", take, read(true));
    await expect(referrerPage.getByText(pitch, { exact: true })).toBeVisible();
    await expect(referrerPage.getByText(/name and files remain hidden until acceptance/)).toBeVisible();
    const verifiedTabs = await tabTo(referrerPage, take); // Do not deliver or charge the waiting request.
    const offline = await retryRead(page, path, api, primary);
    await invite.revoke();
    const revoked = await screen(page, path, "r", "revoked", page.getByText(ASK_INVITE_STATE_COPY.revoked), read(false, true));
    await expect(primary).toHaveCount(0);
    await report("r", width, [fresh, verified, revoked], { tabs, offline, verifiedTabs, destination: "work-email" });
  });

  test(`appeal ${width}`, async ({ page, newContext }) => {
    const { open, expired, submissions } = await decisions(await newContext());
    const path = new URL(open.appealUrl).pathname;
    const read = (token: string, state: "open" | "submitted" | "expired") => ({ api: `/api/appeals/${token}`, status: 200, check: async (response: Response) => {
      const { appeal } = z.strictObject({ appeal: moderationAppealPreviewSchema.strict() }).parse(await response.json());
      expect(appeal.status).toBe(state);
      expect(appeal.canSubmit).toBe(state === "open");
      expect(Date.parse(appeal.deadlineAt) - Date.parse(appeal.issuedAt)).toBe(APPEAL_WINDOW_MS);
    } });
    const field = page.getByRole("textbox", { name: "Your appeal", exact: true });
    const submit = button(page, "Send my appeal");
    const fresh = await screen(page, path, "appeal", "fresh", submit, read(open.token, "open"));
    await expect(heading(page, "Warning")).toBeVisible();
    await expect(page.getByText(reason)).toBeVisible();
    await expect(page.getByText("The 14-day window is open.")).toBeVisible();
    const fieldTabs = await tabTo(page, field);
    const tabs = await enter(page, submit);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toContainText("at least 10 characters");
    await page.keyboard.press("Shift+Tab");
    await expect(field).toBeFocused();
    await page.keyboard.insertText(statement);
    await page.context().setOffline(true);
    await enter(page, submit);
    const offline = await offlineMessage(page, path);
    await expect(field).toHaveValue(statement);
    expect(await submissions()).toBe(0);
    await page.context().setOffline(false);
    const retryTabs = await tabTo(page, submit);
    const [answer] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === `/api/appeals/${open.token}`),
      page.keyboard.press("Enter"),
    ]);
    expect(answer.status()).toBe(201);
    const accepted = heading(page, "Your appeal is with the review team");
    await expect(accepted).toBeVisible();
    const submitted = await screen(page, path, "appeal", "submitted", accepted, read(open.token, "submitted"));
    await expect(field).toHaveCount(0);
    const storedAppeals = await submissions();
    expect(storedAppeals).toBe(1);
    const closed = await screen(page, new URL(expired.appealUrl).pathname, "appeal", "expired",
      heading(page, "The appeal window has closed"), read(expired.token, "expired"));
    await expect(submit).toHaveCount(0);
    await report("appeal", width, [fresh, submitted, closed], {
      tabs, fieldTabs, storedAppeals, emptyRejected: true, draftKept: true, destination: "submitted", offline: { ...offline, retryTabs, status: answer.status() },
    });
  });

  test(`share-card ${width}`, async ({ page, newContext, referrerPage }) => {
    const card = await shareCard(await newContext(), referrerPage);
    const path = new URL(card.shareUrl).pathname;
    expect(path === `/share-card/${card.shareToken}`).toBe(true);
    const api = `/api/referral-share-cards/public/${card.shareToken}`;
    const params = new URLSearchParams({ invite: card.inviteCode });
    // Only the document is served as Pages' built SPA shell. The browser reads the actual card from Express.
    await page.route(url => url.origin === origin && url.pathname === path, route => route.request().resourceType() === "document"
      ? route.fulfill({ path: fileURLToPath(new URL("../../../../dist/public/app-shell.html", import.meta.url)), contentType: "text/html" })
      : route.fallback());
    const primary = link(page, start);
    const fresh = await screen(page, path, "share-card", "fresh", primary, { api, status: 200, check: async response => {
      const body = z.strictObject({ card: z.strictObject({ companyDomain: z.literal(REFERRER_COMPANY), status: z.literal("accepted"), inviteCode: z.string().min(1) }) }).parse(await response.json());
      expect(body.card.inviteCode === card.inviteCode).toBe(true);
    } });
    await expect(heading(page, "Get your own referral.")).toBeVisible();
    await expect(page.getByText(`A private referral request was accepted at ${REFERRER_COMPANY}.`)).toBeVisible();
    await expect(page.getByText("Shared voluntarily. No hiring outcome is implied.")).toBeVisible();
    const tabs = await enter(page, primary);
    await atStart(page, params);
    const offline = await retryRead(page, path, api, primary);
    const direct = await (await newContext()).newPage();
    await localOnly(direct);
    await direct.setViewportSize(viewport);
    const cta = link(direct, "Get your own referral");
    const express = await screen(direct, path, "share-card", "express", cta);
    await expect(heading(direct, `Accepted at ${REFERRER_COMPANY}`)).toBeVisible();
    await expect(direct.getByText("Shared voluntarily. No hiring outcome is implied.")).toBeVisible();
    const expressTabs = await enter(direct, cta);
    await atStart(direct, params);
    await card.revoke();
    expect((await direct.request.get(path)).status()).toBe(404);
    const revoked = await screen(page, path, "share-card", "revoked", heading(page, "This share card isn’t available."), { api, status: 404 });
    await expect(primary).toHaveCount(0);
    await report("share-card", width, [fresh, express, revoked], { tabs, offline, expressTabs, destination: "invited-start", fallbackTabs: await fallback(page) });
  });
});
