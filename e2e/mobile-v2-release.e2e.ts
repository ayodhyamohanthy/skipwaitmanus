// MOBILE-v2-release (D-435 (4)): the released phone landing and sign-in, journeyed against the
// shared, disposable MySQL E2E server with both switches really on (no in-memory transform).
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { z } from "zod";
import { adminCompanyListResponseSchema, adminCompanyResponseSchema } from "../shared/companies";
import { GOAL_LANDING_H1 } from "../shared/landingContent";
import { lockedAskAttachmentSchema } from "../shared/referrerAskView";
import { referrerAccessResponseSchema } from "../shared/referrerAccess";
import { devSignIn, dismissBothRolesPromptIfShown, expect, expectCreated, REASONS, resumePdfBuffer, SEEDED_REFERRER_EMAIL, sendAsk, test } from "./fixtures";
import { settleConsent } from "./consent";
import { capture } from "./mobileV2Capture";


// D-494 on (AUTH-password-everyone-release): a first code sign-in offers the optional passkey step and then
// the save-password sheet before the destination. Decline each as a person would with Not now, then land.
async function finishFirstSignIn(page: Page, destination: string): Promise<void> {
  const target = `${ORIGIN}${destination}`;
  for (let step = 0; step < 4 && !page.url().startsWith(target); step += 1) {
    const notNow = page.getByRole("button", { name: "Not now", exact: true }).first();
    await Promise.race([
      notNow.waitFor({ state: "visible", timeout: 15_000 }).catch(() => undefined),
      page.waitForURL(target, { timeout: 15_000 }).catch(() => undefined),
    ]);
    if (page.url().startsWith(target)) return;
    if (await notNow.isVisible().catch(() => false)) {
      await notNow.click();
      await page.waitForTimeout(200);
    }
  }
  await expect(page).toHaveURL(target);
}

const ORIGIN = "http://127.0.0.1:4312";
/** The two passkey sign-in challenges: each only generates and stores a local WebAuthn challenge, never a provider call. */
const LOCAL_PASSKEY_CHALLENGES: ReadonlySet<string> = new Set(["/api/auth/passkey/login/options", "/api/auth/passkey/referrer/login/options"]);
const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (source: string) => createHash("sha256").update(source).digest("hex");
let preview: ViteDevServer | undefined;
let envDir: string | undefined;
let slug = "";
let companyName = "";
let referrerCookie = "";
// The released source itself: both switches must read true on disk, and the defaults must use them.
const flags = [
  // PERF-phone-budget-2500-next: the switch lives in landingMeta.ts (re-exported by landingContent.ts).
  { file: "shared/landingMeta.ts", declaration: "export const MOBILE_LANDING_V2 = true;" },
  { file: "client/src/pages/Home.tsx", declaration: "<HomeView mobileLandingEnabled={MOBILE_LANDING_V2} />" },
  { file: "client/src/pages/goal/sign-in/GoalSignInPage.tsx", declaration: "export const MOBILE_SIGNIN_V2 = true;" },
  { file: "client/src/pages/goal/sign-in/GoalSignInPage.tsx", declaration: "mobileSignInEnabled = MOBILE_SIGNIN_V2" },
];
let originals: { file: string; sourceSHA256: string; declaration: string }[] = [];
test.use({ baseURL: ORIGIN, contextOptions: { baseURL: ORIGIN }, serviceWorkers: "block", trace: "off" });

test.beforeAll(async ({ request }) => {
  originals = flags.map(({ file, declaration }) => {
    const source = readFileSync(join(root, file), "utf8");
    expect(source.split(declaration).length - 1, `Released switch in ${file}: ${declaration}`).toBe(1);
    return { file, sourceSHA256: hash(source), declaration };
  });
  envDir = mkdtempSync(join(tmpdir(), "mobile-v2-e2e-"));
  preview = await createServer({
    configFile: join(root, "vite.config.ts"), mode: "production", envDir,
    define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify("") },
    server: { host: "127.0.0.1", port: 4312, strictPort: true, open: false,
      proxy: { "/api": { target: `http://127.0.0.1:${process.env.E2E_PORT || 3100}`, changeOrigin: false } } },
  });
  await preview.listen();
  const seed = z.object({ accounts: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(join(root, "e2e/.auth/seed.json"), "utf8")));
  const cookie = seed.accounts["qa.admin@example.com"];
  if (!cookie) throw new Error("Seeded administrator session is required");
  referrerCookie = seed.accounts[SEEDED_REFERRER_EMAIL] ?? "";
  if (!referrerCookie) throw new Error("Seeded referrer session is required");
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
test.afterAll(async () => {
  try {
    for (const target of originals) expect(hash(readFileSync(join(root, target.file), "utf8"))).toBe(target.sourceSHA256);
  } finally {
    await preview?.close();
    if (envDir) rmSync(envDir, { recursive: true });
  }
});

async function isolate(context: BrowserContext) {
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    // D-510/D-538 arrival prompt: this POST only issues a local One Tap nonce and cookie; it contacts no provider and signs nobody in (/one-tap/verify stays refused).
    if (route.request().method() === "POST" && url.pathname === "/api/auth/one-tap/ceremony") return route.continue();
    // These exact POSTs only generate/store a local WebAuthn challenge; they contact no provider. The arrival prompt
    // (DeviceAutoPrompt, D-510) asks for the referrer one on /sign-in?intent=referrer once the email field shows, so
    // whether it lands before the test ends is timing alone (D-1169 race D).
    if (route.request().method() === "POST" && LOCAL_PASSKEY_CHALLENGES.has(url.pathname)) return route.continue();
    // Never contact an email provider or payment endpoint accidentally.
    if (route.request().method() !== "GET" && /^\/api\/(?:auth\/|chargebee\/|payments?\/)/.test(url.pathname)) {
      throw new Error(`Unexpected provider mutation: ${url.pathname}`);
    }
    return route.continue();
  });
  await context.routeWebSocket(/.*/, socket => {
    if (new URL(socket.url()).host === "127.0.0.1:4312") socket.connectToServer();
    else socket.close();
  });
}

for (const viewport of [{ width: 390, height: 664 }, { width: 320, height: 568 }]) {
  test(`mobile released real-api journey ${viewport.width}x${viewport.height}`, async ({ context, page, referrerPage, newContext }, info) => {
    test.setTimeout(180_000);
    context.setDefaultNavigationTimeout(60_000);
    await page.setViewportSize(viewport);
    await referrerPage.setViewportSize(viewport);
    await isolate(context);
    await isolate(referrerPage.context());
    let requestId: number | undefined;
    let withdrawn = false;
    let sessionVerified = false;
    let ownRequestSelected = false;
    let accepted = false;
    let steppedBack = false;
    let referrerSignedIn = false;
    let attachmentId: number | undefined;
    const marker = `mobile-v2-${viewport.width}-${Date.now()}`;
    const jobLink = `https://careers.acme.example/jobs/${marker}-product-designer`;
    // Only these two seeker provider boundaries are simulated. The session is genuine local dev-auth.
    await context.route("**/api/auth/workos/email-code/send", route => route.fulfill({ json: { sent: true } }));
    await context.route("**/api/auth/workos/email-code/verify", async route => {
      await devSignIn(context, "Mobile E2E Seeker");
      await route.fulfill({ json: { signedIn: true } });
    });
    await context.route("**/api/job-link/preview", route => route.fulfill({ json: {
      canonicalUrl: jobLink, status: "fresh", employerConfidence: "verified", companyDomain: "acme.example", companyName,
    } }));
    const openCompany = async () => {
      // MOBILE-E2E-fast-fail: wait for the search screen itself before filling it. A navigation that did not happen
      // used to surface as a three-minute fill timeout with no clue where the page actually was; this fails in 20s
      // on the assertion that says so, and the screenshot on failure shows the screen the run really reached.
      await expect(page.getByTestId("goal-search-input")).toBeVisible({ timeout: 20_000 });
      // D-506 renamed the search box to "Job title, company or job link" and the typeahead renders it as a
      // combobox; the old "Search companies" label no longer exists, so the field is resolved by its current
      // name inside the visible search bar.
      const companyBox = page.locator('[data-testid="goal-search-input"]:visible').getByRole("combobox", { name: "Job title, company or job link", exact: true }).first();
      await expect(companyBox).toBeVisible({ timeout: 20_000 });
      await companyBox.fill(companyName);
      const find = page.getByTestId("search-dual-bar").getByRole("button", { name: "Search", exact: true });
      await expect(find).not.toHaveAttribute("aria-disabled", "true");
      await find.click();
      await expect.poll(() => new URL(page.url()).searchParams.get("company")).toBe(slug);
      await expect(page.getByTestId("goal-drawer").getByText(`Only verified ${companyName} employees can see it`, { exact: true })).toBeVisible();
    };
    try {
      await page.goto("/");
      await settleConsent(page);
      const jobField = page.getByRole("textbox", { name: "Job title or job link", exact: true });
      const referrerEntry = page.getByTestId("landing-referrer-link");
      // The owner-approved front door (Dec 7 concept, D-508) puts the bar's field and its commit on the first
      // screen at 320x568 and 390x664, under the globe; the referrer entry follows just below the fold, so it
      // keeps the strict visible and horizontal checks without the first-screen ratio.
      await capture(page, info, "landing", [jobField, page.getByRole("button", { name: "Search", exact: true })], true);
      await expect(page.getByRole("radiogroup")).toHaveCount(0);
      await jobField.fill("https://boards.greenhouse.io/stripe/jobs/5512345");
      await expect(jobField).toHaveAttribute("name", "jobUrl");
      await expect(page.getByRole("button", { name: "Request a referral", exact: true })).toBeVisible();
      await jobField.fill("UI/UX Designer");
      await expect(jobField).toHaveAttribute("name", "q");
      await expect(page.getByRole("button", { name: "Search", exact: true })).toBeVisible();
      await jobField.clear();
      await capture(page, info, "landing-referrer", [referrerEntry]);
      await referrerEntry.click();
      // REFER-door (D-511): the referrer meets the policy question and the five rules before
      // any work email; Yes carries on to the unchanged work-email sign-in.
      await expect(page).toHaveURL(`${ORIGIN}/refer`);
      await capture(page, info, "refer-door", [page.getByTestId("refer-policy"), page.getByTestId("refer-commit")], true);
      await page.getByRole("button", { name: "Yes", exact: true }).click();
      await page.getByTestId("refer-commit").click();
      expect(new URL(page.url()).searchParams.get("intent")).toBe("referrer");
      await capture(page, info, "referrer-initial", [page.getByLabel("Work email", { exact: true }), page.getByRole("button", { name: "Send my code", exact: true })], true);
      await expect(page.getByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/ })).toHaveCount(0);
      await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
      // Referrer sign-in, completed in its own signed-out context. Only the work-email code send/verify
      // provider boundary is simulated; verify lands the seeded verified referrer's genuine local session.
      const referrerContext = await newContext();
      await isolate(referrerContext);
      await referrerContext.route("**/api/auth/otp/send", route => route.fulfill({ json: { sent: true } }));
      await referrerContext.route("**/api/auth/otp/verify", async route => {
        await referrerContext.addCookies([{ name: "app_session_id", value: referrerCookie, url: ORIGIN }]);
        await route.fulfill({ json: { signedIn: true } });
      });
      const referrerSignIn = await referrerContext.newPage();
      await referrerSignIn.setViewportSize(viewport);
      await referrerSignIn.goto("/");
      await settleConsent(referrerSignIn);
      await referrerSignIn.getByTestId("landing-referrer-link").click();
      // Same door (D-511): a policy answer, then the work-email sign-in, unchanged.
      await expect(referrerSignIn).toHaveURL(`${ORIGIN}/refer`);
      await referrerSignIn.getByRole("button", { name: "Yes", exact: true }).click();
      await referrerSignIn.getByTestId("refer-commit").click();
      await referrerSignIn.getByLabel("Work email", { exact: true }).fill(SEEDED_REFERRER_EMAIL);
      await referrerSignIn.getByRole("button", { name: "Send my code", exact: true }).click();
      const verifyCode = referrerSignIn.getByRole("button", { name: "Verify & sign in", exact: true });
      await capture(referrerSignIn, info, "referrer-code", [referrerSignIn.getByLabel("Six-digit code", { exact: true }), verifyCode], true);
      await referrerSignIn.getByLabel("Six-digit code", { exact: true }).fill("123456");
      await verifyCode.click();
      await finishFirstSignIn(referrerSignIn, "/referrer-setup");
      await expect(referrerSignIn.getByRole("heading", { level: 1, name: "Getting referral requests in your DMs? Send them your SkipWait link.", exact: true })).toBeVisible();      referrerSignedIn = true;
      await capture(referrerSignIn, info, "referrer-signed-in");
      // An unqualified phone entry asks for the role first, with both roles on one screen.
      await page.goto("/sign-in");
      await expect(page.getByRole("heading", { level: 1, name: "What brings you here?", exact: true })).toBeVisible();
      await capture(page, info, "sign-in-role", [page.getByRole("button", { name: /I want a referral/ }), page.getByRole("button", { name: /I can refer someone/ })], true);
      // Front-door split (owner, 21 Dec 2026): the landing-to-search transition is covered by e2e/front-door.e2e.ts,
      // which asserts the destination itself. This journey starts where its subject begins, so a slow bundle on the
      // landing can no longer take the whole real-api journey - and with it the release gate - down.
      await page.goto("/explore");
      await openCompany();
      await capture(page, info, "signed-out-company");
      await page.getByTestId("goal-drawer").getByRole("button", { name: "Close", exact: true }).click();
      await page.goto("/sign-in?intent=seeker");
      await capture(page, info, "seeker-initial", [page.getByLabel("Email address", { exact: true }), page.getByRole("button", { name: "Email me a sign-in link", exact: true })], true);
      await page.getByLabel("Email address", { exact: true }).fill("mobile.candidate@example.com");
      await page.getByRole("button", { name: "Email me a sign-in link", exact: true }).click();
      await capture(page, info, "seeker-code", [page.getByLabel("Six-digit code", { exact: true }), page.getByRole("button", { name: "Sign in", exact: true })], true);
      await page.getByLabel("Six-digit code", { exact: true }).fill("123456");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await finishFirstSignIn(page, "/explore");
      const me = await context.request.get("/api/trpc/auth.me?batch=1");
      expect(me.status()).toBe(200);
      z.array(z.object({ result: z.object({ data: z.object({ json: z.object({ id: z.number().int().positive() }) }) }) })).min(1).parse(await me.json());
      sessionVerified = true;
      await openCompany();
      const drawer = page.getByTestId("goal-drawer");
      await drawer.getByLabel("Job link", { exact: true }).fill(jobLink);
      await drawer.getByLabel("Job link", { exact: true }).blur();
      await drawer.getByPlaceholder(/One result/).fill(`${marker}: Built an accessible onboarding flow used by forty teams.`);
      await drawer.getByPlaceholder(/Another result/).fill(REASONS[1]);
      await drawer.getByPlaceholder(/A third reason/).fill(REASONS[2]);
      const fileName = `${marker}-resume.pdf`;
      // AUTOFILL-release (D-475): choosing a PDF starts its upload immediately, so watch for the
      // upload completion before choosing the file (it can finish before Send).
      const upload = page.waitForResponse(result => result.request().method() === "POST" && /^\/api\/documents\/uploads\/[^/]+\/complete$/.test(new URL(result.url()).pathname));
      await drawer.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: "application/pdf", buffer: resumePdfBuffer() });
      const quote = await context.request.get("/api/company-referrals/quote", { params: { url: jobLink } });
      expect(quote.status()).toBe(200);
      z.object({ cost: z.number().nonnegative(), shortfall: z.literal(0) }).parse(await quote.json());
      await capture(page, info, "composer-company", [drawer.getByRole("button", { name: "Send referral request", exact: true })]);
      const response = page.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === "/api/company-referrals");
      const { status } = await sendAsk(page);
      expectCreated(status);
      requestId = z.object({ requestId: z.number().int().positive() }).parse(await (await response).json()).requestId;
      expect((await upload).status()).toBe(201);
      attachmentId = z.object({ id: z.number().int().positive() }).parse(await (await upload).json()).id;
      await expect(drawer.getByText(`Referral request sent to ${companyName}.`, { exact: true })).toBeVisible();
      await dismissBothRolesPromptIfShown(page);
      await expect(drawer.getByRole("link", { name: "Track this referral", exact: true })).toHaveAttribute("href", `/conversation/${requestId}`);
      await capture(page, info, "request-success", [drawer.getByRole("link", { name: "Track this referral", exact: true })]);
      const access = await referrerPage.context().request.get("/api/company-referrals/access");
      expect(access.status()).toBe(200);
      const verdict = referrerAccessResponseSchema.parse(await access.json());
      expect(verdict.verifiedCompanyAccess).toBe(true);
      expect(verdict.workEmailDomain).toBe("acme.example");
      expect(verdict.codeRequired).not.toBe(true);
      await referrerPage.goto("/");
      await settleConsent(referrerPage);
      await expect(referrerPage).toHaveURL(/\/referrer-home$/);
      await expect(referrerPage.getByRole("heading", { name: "Getting referral requests in your DMs? Send them your SkipWait link.", exact: true })).toBeVisible();
      await capture(referrerPage, info, "referrer-home");
      const inbox = await referrerPage.context().request.get("/api/company-referrals/inbox");
      expect(inbox.status()).toBe(200);
      const rows = z.object({ requests: z.array(z.object({ id: z.number().int().positive() })) }).parse(await inbox.json()).requests;
      expect(rows.some(row => row.id === requestId), "The covered request must reach this verified referrer's real inbox").toBe(true);
      const previewResponse = await referrerPage.context().request.get(`/api/company-referrals/${requestId}/preview`);
      expect(previewResponse.status()).toBe(200);
      const previewBody = z.object({ request: z.object({ id: z.literal(requestId), candidateName: z.never().optional(), candidateMessage: z.string(), attachments: z.array(lockedAskAttachmentSchema.strict()).length(1) }) }).parse(await previewResponse.json());
      expect(previewBody.request.candidateMessage).toContain(marker);
      expect((await referrerPage.request.get(`/api/documents/${attachmentId}`)).status()).toBe(404);
      await referrerPage.goto(`/queue?request=${requestId}`);
      const detail = referrerPage.getByRole("region", { name: "Request detail" });
      await expect(detail.getByText(new RegExp(marker)).first()).toBeVisible();
      await expect(detail.getByText("Mobile E2E Seeker", { exact: true })).toHaveCount(0);
      await expect(detail.getByText(fileName, { exact: true })).toHaveCount(0);
      ownRequestSelected = true;
      const accept = detail.getByRole("button", { name: "Accept & connect", exact: true });
      await expect(accept).not.toHaveAttribute("aria-disabled", "true");
      await capture(referrerPage, info, "referrer-queue", [accept]);
      const decision = referrerPage.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === `/api/company-referrals/${requestId}/one-click-review`);
      await accept.click();
      // FIRSTVISIT-accept-confirm: the button opens the accept step; its ticked Accept decides.
      const acceptStep = detail.getByRole("group", { name: "Accept this request" });
      // REFER-honest-vouch: the question opens unanswered; the answer and the tick both precede Accept.
      await expect(acceptStep.getByRole("radio", { checked: true })).toHaveCount(0);
      await acceptStep.getByRole("radio", { name: "I know their work" }).check();
      await acceptStep.getByRole("checkbox").check();
      await capture(referrerPage, info, "referrer-accept-step", [acceptStep.getByRole("group", { name: "How do you know this person?" }), acceptStep.getByRole("button", { name: "Accept", exact: true })]);
      await acceptStep.screenshot({ path: info.outputPath("mobile-v2-referrer-accept-step-element.png") });
      await acceptStep.getByRole("button", { name: "Accept", exact: true }).click();
      const answer = await decision;
      expect(answer.status()).toBe(200);
      z.object({ status: z.literal("approved"), vouchBasis: z.literal("known_work"), replayed: z.literal(false) }).parse(await answer.json());
      accepted = true;
      await expect(referrerPage).toHaveURL(`${ORIGIN}/conversation/${requestId}`);
      await expect(referrerPage.getByRole("region", { name: "The referral request" }).getByText("Mobile E2E Seeker", { exact: true })).toBeVisible();
      await expect(referrerPage.getByRole("link", { name: fileName, exact: true })).toHaveAttribute("href", `/api/documents/${attachmentId}`);
      expect((await referrerPage.request.get(`/api/documents/${attachmentId}`)).status()).toBe(200);
      await capture(referrerPage, info, "referrer-accepted", [referrerPage.getByRole("link", { name: fileName, exact: true })]);
    } finally {
      try {
        if (requestId !== undefined) {
          // Reconcile from the seeker's own read even if the acceptance response/UI failed.
          const mine = await context.request.get("/api/company-referrals/mine");
          expect(mine.status()).toBe(200);
          const own = z.object({ requests: z.array(z.object({ id: z.number(), status: z.string() })) }).parse(await mine.json()).requests.find(row => row.id === requestId);
          if (!own) throw new Error("The newly created request is missing from its owner's read");
          if (own.status === "approved") {
            const back = await referrerPage.request.post(`/api/company-referrals/${requestId}/step-back`);
            expect(back.status()).toBe(200);
            z.object({ steppedBack: z.literal(true) }).parse(await back.json());
            steppedBack = true;
            expect((await referrerPage.request.get(`/api/documents/${attachmentId}`)).status()).toBe(404);
          }
          const result = await context.request.post(`/api/company-referrals/${requestId}/withdraw`);
          expect(result.status(), "Withdraw only this test's own request").toBe(200);
          z.object({ withdrawn: z.literal(true), requestId: z.literal(requestId), status: z.literal("withdrawn") }).parse(await result.json());
          withdrawn = true;
        }
      } finally {
        const diskSourceUnchanged = originals.every(target => hash(readFileSync(join(root, target.file), "utf8")) === target.sourceSHA256);
        const receipt = info.outputPath("mobile-v2-receipt.json");
        writeFileSync(receipt, JSON.stringify({
          viewport, mode: "production", source: "released switches on disk, no transform", releasedFlags: originals,
          diskSourceUnchanged, sessionVerified, referrerSignedIn, requestCreated: requestId !== undefined, withdrawn, ownRequestSelected, accepted, steppedBack,
          realBoundaries: ["local dev-auth session", "directory", "access", "quote", "resume upload", "request creation", "locked preview/document denial", "acceptance/document access", "referrer step-back", "owner withdrawal", "MySQL E2E harness"],
          realAllowedAuthPosts: [...LOCAL_PASSKEY_CHALLENGES],
          simulated: ["seeker email-code send", "seeker email-code verify provider boundary", "referrer work-email code send", "referrer work-email code verify provider boundary", "job-link preview"],
          gaps: ["real email/provider login", "desktop", "physical device/AT/languages", "offline/slow network", "canonical-live release"],
          activationProof: false,
        }, null, 2) + "\n");
        await info.attach("mobile-v2-receipt", { contentType: "application/json", path: receipt });
        expect(diskSourceUnchanged).toBe(true);
      }
    }
  });
}

test("desktop 1280x800 keeps the incumbent landing and sign-in with both switches on", async ({ context, page }, info) => {
  test.setTimeout(120_000);
  context.setDefaultNavigationTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await isolate(context);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: GOAL_LANDING_H1, exact: true })).toBeVisible();
  await expect(page.getByTestId("goal-mobile-landing")).toHaveCount(0);
  await capture(page, info, "desktop-landing", [page.getByRole("button", { name: "Search", exact: true }).first()], true);
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to find or give a referral.", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "I am here to" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "What brings you here?" })).toHaveCount(0);
  await capture(page, info, "desktop-sign-in", [page.getByRole("button", { name: /Find a referral/ })], true);
  await page.goto("/sign-in?intent=referrer");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in to find or give a referral.", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue with (Google|Microsoft|GitHub|LinkedIn|Slack)/ })).toHaveCount(0);
  await capture(page, info, "desktop-sign-in-referrer", [page.getByLabel("Company email", { exact: true })], true);
});
