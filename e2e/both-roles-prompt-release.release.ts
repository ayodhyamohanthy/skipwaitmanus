// MOBILE-app-flow release precheck: use e2e/bothRolesPromptRelease.config.ts explicitly.
// Prepare a disposable loopback MySQL database first; the config owns its fresh API on port 33163.
// BOTH_ROLES_PROMPT must really be true in source and the built API; no flag transform or mocked eligibility.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Connection } from "mysql2/promise";
import type { BrowserContext, Page } from "playwright/test";
import { z } from "zod";
import { adminCompanyResponseSchema } from "../shared/companies";
import { BOTH_ROLES_CODE_COPY, BOTH_ROLES_COPY, BOTH_ROLES_DONE_COPY, BOTH_ROLES_ERRORS,
  BOTH_ROLES_PROMPT_DISMISS_PATH, BOTH_ROLES_PROMPT_PATH,
  bothRolesPromptDismissResponseSchema, bothRolesPromptResponseSchema } from "../shared/bothRolesPrompt";
import { referrerAccessResponseSchema } from "../shared/referrerAccess";
import { attachResume, devSignIn, expect, expectCreated, sendAsk, test, writeAsk } from "./fixtures";
import { capture, facts, installDelivery, isolate, localDatabase, ORIGIN, receipt, releaseSources, requestState, ROOT, startPreview,
  type BothRolesReleaseSourceHash } from "./bothRolesPromptRelease";

type Company = { name: string; domain: string; slug: string };
let db: Connection | undefined;
let closePreview: (() => Promise<void>) | undefined;
let company: Company | undefined;
let sources: BothRolesReleaseSourceHash[] = [];
const run = randomUUID().replaceAll("-", "").slice(0, 10);
test.use({ baseURL: ORIGIN, contextOptions: { baseURL: ORIGIN }, serviceWorkers: "block", trace: "off", video: "off", screenshot: "off" });

test.beforeAll(async ({ browser }) => {
  sources = releaseSources();
  db = await localDatabase();
  closePreview = await startPreview();
  const admin = await browser.newContext({ baseURL: ORIGIN, serviceWorkers: "block" });
  try {
    await isolate(admin);
    const seed = z.object({ accounts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(join(ROOT, "e2e/.auth/seed.json"), "utf8")));
    const cookie = seed.accounts["qa.admin@example.com"];
    if (!cookie) throw new Error("The shared E2E harness must supply its local administrator");
    await admin.addCookies([{ name: "app_session_id", value: cookie, url: ORIGIN }]);
    const domain = `employer-c363-${run}.example`;
    const created = await admin.request.post("/api/admin/companies", { data: {
      name: "Fictional Prompt Hiring", slug: `prompt-release-${run}`, initials: "PH", industry: "Technology", location: "Remote",
      functions: ["Engineering", "Design"], blurb: "Fictional local release-proof employer.", primaryDomain: domain, status: "listed",
    } });
    expect(created.status()).toBe(201);
    const result = adminCompanyResponseSchema.parse(await created.json()).company;
    company = { name: result.name, slug: result.slug, domain };
  } finally { await admin.close(); }
});
test.afterAll(async () => { try { await closePreview?.(); } finally { await db?.end(); } });

function fixture() {
  if (!db || !company) throw new Error("Missing disposable release fixture");
  return { db, company };
}
async function accountId(context: BrowserContext) {
  const response = await context.request.get("/api/dev-auth/session");
  expect(response.status()).toBe(200);
  return z.object({ signedIn: z.literal(true), account: z.object({ id: z.number().int().positive() }) }).parse(await response.json()).account.id;
}
async function prompt(context: BrowserContext, requestId: number) {
  const response = await context.request.get(BOTH_ROLES_PROMPT_PATH, { params: { requestId } });
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  return bothRolesPromptResponseSchema.parse(await response.json()).show;
}
async function createRequest(context: BrowserContext, page: Page, target: Company, marker: string) {
  await page.goto("/ask");
  await writeAsk(page, `https://careers.${target.domain}/jobs/${marker}-product-designer`);
  // AUTOFILL-release (D-475): choosing a PDF starts its upload immediately, so watch for the
  // upload completion before attaching the file (it can finish before Send).
  const upload = page.waitForResponse(response => response.request().method() === "POST" && /^\/api\/documents\/uploads\/[^/]+\/complete$/.test(new URL(response.url()).pathname));
  const created = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals");
  const offered = page.waitForResponse(response => response.request().method() === "GET" && new URL(response.url()).pathname === BOTH_ROLES_PROMPT_PATH);
  await attachResume(page);
  await expect(page.getByRole("heading", { level: 1, name: `Get referred at ${target.name}.`, exact: true })).toBeVisible();
  const { status } = await sendAsk(page);
  expectCreated(status);
  expect((await upload).status(), "resume uploaded through the real server").toBe(201);
  const requestId = z.object({ requestId: z.number().int().positive() }).parse(await (await created).json()).requestId;
  const offer = await offered;
  expect(offer.status()).toBe(200);
  const show = bothRolesPromptResponseSchema.parse(await offer.json()).show;
  expect(await prompt(context, requestId)).toBe(show);
  return { requestId, show };
}
async function initialSheet(page: Page) {
  const sheet = page.getByRole("dialog", { name: BOTH_ROLES_COPY.title, exact: true });
  const email = sheet.getByLabel(BOTH_ROLES_COPY.emailLabel, { exact: true });
  const verify = sheet.getByRole("button", { name: BOTH_ROLES_COPY.verify, exact: true });
  const notNow = sheet.getByRole("button", { name: BOTH_ROLES_COPY.notNow, exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(BOTH_ROLES_COPY.privacy, { exact: true })).toBeVisible();
  await expect(sheet).toBeFocused();
  for (const control of [email, verify, notNow, email]) { await page.keyboard.press("Tab"); await expect(control).toBeFocused(); }
  expect(await email.evaluate(element => { const style = getComputedStyle(element); return element.matches(":focus-visible") && (style.boxShadow !== "none" || style.outlineStyle !== "none"); }), "keyboard focus is visible").toBe(true);
  return { sheet, email, verify, notNow };
}
async function sentState(page: Page, name: string) {
  await expect(page.getByTestId("both-roles-sheet")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: `Referral request sent to ${name}.`, exact: true })).toBeVisible();
  return [page.getByRole("link", { name: "Ask another company", exact: true }), page.getByRole("link", { name: "See my referrals", exact: true })];
}
async function withdraw(context: BrowserContext, requestIds: number[]) {
  for (const requestId of requestIds) {
    const response = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
    expect(response.status(), "withdraw only this journey's own local request").toBe(200);
    z.object({ withdrawn: z.literal(true) }).parse(await response.json());
  }
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 664 }, { width: 320, height: 568 }]) {
  test.describe(`both-roles release ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: viewport.width < 641, contextOptions: { baseURL: ORIGIN, viewport, hasTouch: viewport.width < 641 } });
    test.beforeEach(async ({ context }) => {
      await isolate(context);
      const { company } = fixture();
      await context.route("**/api/job-link/preview", async route => {
        const body = z.object({ url: z.url() }).parse(route.request().postDataJSON());
        await route.fulfill({ json: { canonicalUrl: body.url, status: "fresh", employerConfidence: "verified",
          companyDomain: company.domain, companyName: company.name } });
      });
      await devSignIn(context, "Fictional Prompt Seeker");
    });

    test("first request opens once; Not now persists, replays and survives remount", async ({ context, page }, info) => {
      test.setTimeout(180_000);
      context.setDefaultNavigationTimeout(60_000);
      const { db, company } = fixture();
      const requestIds: number[] = [];
      const checks: string[] = [];
      try {
        const userId = await accountId(context);
        expect(await facts(db, userId)).toMatchObject({ requests: 0, dismissals: 0, verified: 0 });
        const first = await createRequest(context, page, company, `dismiss-${viewport.width}-${run}`);
        requestIds.push(first.requestId);
        expect(first.show).toBe(true);
        expect(await facts(db, userId)).toEqual({ requests: 1, firstRequestId: first.requestId, attached: 1, dismissals: 0, verified: 0 });
        const original = await requestState(db, userId, first.requestId);
        const { email, verify, notNow } = await initialSheet(page);
        await capture(page, info, "first-request", [email, verify, notNow]);
        checks.push("genuine fresh session, uploaded resume, sole first request and eligible sheet", "keyboard focus trap, visible focus, labels, axe and viewport targets");
        const dismissed = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === BOTH_ROLES_PROMPT_DISMISS_PATH);
        await notNow.focus();
        await page.keyboard.press("Enter");
        const answer = await dismissed;
        expect(answer.status()).toBe(200);
        bothRolesPromptDismissResponseSchema.parse(await answer.json());
        expect(await prompt(context, first.requestId)).toBe(false);
        const saved = await facts(db, userId);
        expect(saved.dismissals).toBe(1);
        for (const replay of await Promise.all([1, 2].map(() => context.request.post(BOTH_ROLES_PROMPT_DISMISS_PATH,
          { headers: { Origin: ORIGIN }, data: { requestId: first.requestId } })))) {
          expect(replay.status()).toBe(200);
          bothRolesPromptDismissResponseSchema.parse(await replay.json());
        }
        expect(await facts(db, userId)).toEqual(saved);
        expect(await requestState(db, userId, first.requestId)).toEqual(original);
        await capture(page, info, "dismissed", await sentState(page, company.name));
        checks.push("real dismissal POST and concurrent replay leave one durable receipt and unchanged request/profile");
        await page.reload();
        expect(await prompt(context, first.requestId)).toBe(false);
        expect(await facts(db, userId)).toEqual(saved);
        const second = await createRequest(context, page, company, `dismiss-remount-${viewport.width}-${run}`);
        requestIds.push(second.requestId);
        expect(second.show).toBe(false);
        await capture(page, info, "dismissed-remount", await sentState(page, company.name));
        checks.push("persisted first-request suppression after reload and no sheet on next composer mount");
      } finally { try { await withdraw(context, requestIds); } finally { await receipt(info, "dismissal", sources, checks, viewport); } }
    });

    test("work code verifies and enrolls this account; verified accounts get no later sheet", async ({ context, page }, info) => {
      test.setTimeout(180_000);
      context.setDefaultNavigationTimeout(60_000);
      const { db, company } = fixture();
      const requestIds: number[] = [];
      const checks: string[] = [];
      const domain = `insider-c363-${run}-${viewport.width}.example`;
      const emailAddress = `candidate@${domain}`;
      const delivery = await installDelivery(context, db, domain, { jwtSecret: process.env.E2E_JWT_SECRET || "e2e-only-session-secret-not-used-anywhere-else", workEmailHmacKey: process.env.WORK_EMAIL_HMAC_KEY });
      try {
        const userId = await accountId(context);
        const first = await createRequest(context, page, company, `verify-${viewport.width}-${run}`);
        requestIds.push(first.requestId);
        expect(first.show).toBe(true);
        const original = await requestState(db, userId, first.requestId);
        const { sheet, email, verify, notNow } = await initialSheet(page);
        await email.fill("fictional-person@gmail.com");
        await verify.click();
        await expect(sheet.getByRole("alert")).toHaveText(BOTH_ROLES_ERRORS.personal);
        expect(delivery.sends()).toBe(0);
        await capture(page, info, "personal-email-error", [email, verify, notNow]);
        await email.fill(emailAddress);
        await context.setOffline(true);
        await expect(verify).toHaveAttribute("aria-disabled", "true");
        await verify.click();
        expect(delivery.sends()).toBe(0);
        await capture(page, info, "offline", [email, verify, notNow]);
        await context.setOffline(false);
        await expect(verify).not.toHaveAttribute("aria-disabled", "true");
        checks.push("personal inbox refused locally; offline send blocked with reconnect recovery");
        await verify.click();
        const code = page.getByLabel(BOTH_ROLES_CODE_COPY.label, { exact: true });
        const confirm = page.getByRole("button", { name: BOTH_ROLES_CODE_COPY.confirm, exact: true });
        await expect(code).toBeFocused();
        await expect(code).toHaveAttribute("autocomplete", "one-time-code");
        expect(delivery.sends()).toBe(1);
        await capture(page, info, "code", [code, confirm, page.getByRole("button", { name: BOTH_ROLES_CODE_COPY.changeEmail, exact: true }), page.getByRole("button", { name: BOTH_ROLES_CODE_COPY.resend, exact: true })]);
        const verified = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/work-email/otp/verify");
        const enrolled = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/company-referrals/verify-work-email");
        await code.fill(delivery.code());
        await confirm.click();
        expect((await verified).status()).toBe(200);
        z.object({ verified: z.literal(true), receipt: z.string().min(20) }).parse(await (await verified).json());
        expect((await enrolled).status()).toBe(200);
        z.object({ verified: z.literal(true), workEmailDomain: z.literal(domain) }).parse(await (await enrolled).json());
        const done = page.getByRole("button", { name: BOTH_ROLES_DONE_COPY.done, exact: true });
        await expect(page.getByRole("heading", { name: BOTH_ROLES_DONE_COPY.title(domain), exact: true })).toBeVisible();
        await expect(done).toBeFocused();
        await capture(page, info, "verified", [done]);
        await delivery.assertConsumed(userId, emailAddress);
        expect(await accountId(context)).toBe(userId);
        expect(await facts(db, userId)).toEqual({ requests: 1, firstRequestId: first.requestId, attached: 1, dismissals: 0, verified: 1 });
        expect(await requestState(db, userId, first.requestId)).toEqual(original);
        expect(await prompt(context, first.requestId)).toBe(false);
        const access = await context.request.get("/api/company-referrals/access");
        expect(access.status()).toBe(200);
        expect(referrerAccessResponseSchema.parse(await access.json())).toMatchObject({ verifiedCompanyAccess: true, workEmailDomain: domain });
        checks.push("real OTP consumed, account-bound receipt issued and redeemed, original session/account preserved", "verified first-request suppression before any second request; existing request unchanged");
        await done.click();
        await sentState(page, company.name);
        await page.reload();
        const second = await createRequest(context, page, company, `verified-remount-${viewport.width}-${run}`);
        requestIds.push(second.requestId);
        expect(second.show).toBe(false);
        await capture(page, info, "verified-already", await sentState(page, company.name));
        checks.push("real next request after verification and remount shows sent state without sheet");
      } finally { try { await context.setOffline(false); await withdraw(context, requestIds); } finally { await receipt(info, "verification", sources, checks, viewport); } }
    });
  });
}
