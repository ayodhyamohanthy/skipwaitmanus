// Shared journey helpers (GATE-e2e-journeys, D-212). Every journey fails on any
// page error or any 5xx response in any browser context it opens, and signs
// people in only through the dev plane (/api/dev-auth/login) or the sessions
// scripts/seed-test-accounts.ts minted (e2e/.auth/seed.json). The seeded
// referrer is a plain test_seed session; the seeder confirmed its work email in
// that same session through the real step-up send/verify handlers, with the
// code captured locally (D-057 §0b.8a), so the referrer gate lets it act.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type APIRequestContext, type Browser, type BrowserContext, type Page, type Request } from "playwright/test";
import { pdfFixture } from "../server/fixtures/documents/pdf";
import { BOTH_ROLES_COPY, BOTH_ROLES_PROMPT_DISMISS_PATH } from "../shared/bothRolesPrompt";
import { typedRemainder } from "@shared/typedRemainder";

export { expect };

export const SEEDED_REFERRER_EMAIL = "qa.referrer@acme.example";
export const REFERRER_COMPANY = "acme.example";

type Seed = { accounts: Record<string, string> };

export function seededCookie(email: string): string {
  const seed = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), ".auth", "seed.json"), "utf8")) as Seed;
  const cookie = seed.accounts[email];
  if (!cookie) throw new Error(`no seeded session for ${email}; run node scripts/e2e-server.mjs start`);
  return cookie;
}

type Fixtures = {
  /** Page errors and 5xx responses seen in every context of this journey. */
  breakage: string[];
  /** A fresh, watched, signed-out browser context. */
  /** A fresh context; pass browser options to say what kind of device it is (hasTouch/isMobile make the pointer coarse). */
  newContext: (options?: Parameters<Browser["newContext"]>[0]) => Promise<BrowserContext>;
  /** A watched page signed in as the seeded verified referrer at acme.example, its session already stepped up. */
  referrerPage: Page;
};

/**
 * The APIRequestContext is not a page: Playwright emits no context event for its requests. Measured on the pinned
 * playwright, a 5xx from context.request.*, from page.request.* and from a service worker's own fetch never reaches
 * the context "response" listener in watch() (a page's own fetch does). This file's own helpers make requests through
 * it - referrerPage's /access probe, devSignIn, every journey that reads the server directly - so a 5xx there passed
 * the afterEach guard unseen. get/post/put/patch/delete/head all delegate to fetch on the context's one instance,
 * which page.request shares, so wrapping fetch covers every verb.
 */
const apiWatched = new WeakSet<APIRequestContext>();

function watchApiRequests(context: BrowserContext, breakage: string[]) {
  const api = context.request;
  if (apiWatched.has(api)) return;
  apiWatched.add(api);
  const original = api.fetch.bind(api);
  api.fetch = async (urlOrRequest, options) => {
    const response = await original(urlOrRequest, options);
    if (response.status() >= 500) {
      const method = (options?.method ?? (typeof urlOrRequest === "string" ? "GET" : urlOrRequest.method())).toUpperCase();
      const url = typeof urlOrRequest === "string" ? urlOrRequest : urlOrRequest.url();
      breakage.push(`${response.status()} ${method} ${url}`);
    }
    return response;
  };
}

function watch(context: BrowserContext, breakage: string[]) {
  const pageWatch = (page: Page) => page.on("pageerror", error => breakage.push(`page error on ${page.url()}: ${error.message}`));
  context.pages().forEach(pageWatch);
  context.on("page", pageWatch);
  context.on("response", response => { if (response.status() >= 500) breakage.push(`${response.status()} ${response.request().method()} ${response.url()}`); });
  watchApiRequests(context, breakage);
}

export const test = base.extend<Fixtures>({
  breakage: async ({}, use) => { await use([]); },
  context: async ({ context, breakage }, use) => { watch(context, breakage); await use(context); },
  newContext: async ({ browser, breakage, contextOptions }, use) => {
    const opened: BrowserContext[] = [];
    await use(async (options: Parameters<Browser["newContext"]>[0] = {}) => {
      const context = await browser.newContext({ ...contextOptions, serviceWorkers: "block", ...options });
      watch(context, breakage);
      opened.push(context);
      return context;
    });
    for (const context of opened) await context.close();
  },
  referrerPage: async ({ newContext, baseURL }, use) => {
    const context = await newContext();
    await context.addCookies([{ name: "app_session_id", value: seededCookie(SEEDED_REFERRER_EMAIL), url: baseURL! }]);
    // The gate is unchanged: this session acts only because its own step-up proof exists. Fail loudly if it does not.
    const access = await context.request.get("/api/company-referrals/access");
    expect(access.status(), "the seeded referrer's /access").toBe(200);
    const verdict = (await access.json()) as { verifiedCompanyAccess?: boolean; codeRequired?: boolean };
    expect(verdict.verifiedCompanyAccess, "the seeded referrer is verified at acme.example").toBe(true);
    expect(verdict.codeRequired, "the seeded referrer session has no step-up proof; re-run node scripts/e2e-server.mjs start").not.toBe(true);
    await use(await context.newPage());
  },
});

// Runs after each journey's own body: a page error or a 5xx anywhere fails it.
test.afterEach(async ({ breakage }) => {
  expect(breakage, "page errors or 5xx responses during the journey").toEqual([]);
});

let unique = 0;
export function uniqueSuffix(): string { unique += 1; return `${Date.now().toString(36)}${unique}`; }

/** Signs a fresh seeker in on the dev plane (the cookie lands in the context). */
export async function devSignIn(context: BrowserContext, name = "E2E Seeker"): Promise<{ email: string }> {
  const email = `seeker.${uniqueSuffix()}@example.com`;
  const response = await context.request.post("/api/dev-auth/login", { data: { name, email } });
  expect(response.ok(), `dev sign-in answered ${response.status()}`).toBeTruthy();
  return { email };
}

/**
 * The app's sign-in buttons go to /api/auth/workos/sign-in?returnTo=..., which
 * does not exist on the dev plane. This stands in for the provider: it signs a
 * fresh seeker in on the dev plane and returns to the page's own returnTo, as
 * the WorkOS callback does.
 */
export async function routeSignInThroughDevPlane(context: BrowserContext): Promise<{ signedIn: () => boolean; returnTo: () => string | null }> {
  let returnTo: string | null = null;
  await context.route(/(?:\/api\/auth\/workos\/sign-in|\/sign-in)(?:\?|$)/, async route => {
    returnTo = new URL(route.request().url()).searchParams.get("returnTo");
    await devSignIn(context);
    await route.fulfill({ status: 302, headers: { location: returnTo ?? "/" } });
  });
  return { signedIn: () => returnTo !== null, returnTo: () => returnTo };
}

export const REASONS = [
  "Led a checkout redesign that cut drop-off 18%.",
  "Shipped a design system used by 40 teams.",
  "Built the onboarding flow end to end.",
];

export function acmeJobLink(): string {
  return `https://careers.${REFERRER_COMPANY}/jobs/${uniqueSuffix()}-product-designer`;
}

/** Fills the /ask composer: job link and three reasons. */
export async function writeAsk(page: Page, jobLink = acmeJobLink()): Promise<string> {
  const link = page.getByLabel("Job link");
  // Refs #5168: in CI the link's one-shot `fill` (one CDP Input.insertText, an IME commit) was lost now and
  // then when it ran on the frame the form first painted while its first data committed. No trace frame or
  // snapshot shows the text in the field and no composer path clears it; in failing runs the field's focus
  // ring paints only after the fill returns, in passing runs at once. Key presses are how a person enters a
  // link and avoid the IME commit; the check names a lost link in seconds instead of a 120 s wait at Send.
  // A key press can itself be dropped on a busy runner: main CI run 53116031687 at 390 px typed the link and
  // the field held `.../mycs57iq16-productdesigner` (the hyphen was lost), while the same journey passed at
  // 1280 and 320 in the same run. Type the link again, bounded, when the field does not hold it exactly.
  //
  // ASK-link-dropped-key (1 Jan 2027): clearing and retyping the whole link was the wrong repair, because it
  // treats a dropped key as bad luck and re-rolls the dice. It failed three times on three unrelated pull
  // requests in one afternoon (#7850, #7873, #7922), and the #7922 run names the mechanism exactly: expected
  // `.../mycto1ut6-product-designer`, the field held `.../mycto1ut6-product-esigner` - one key, lost in the
  // middle, with all three attempts losing one. The repair now starts from where the field diverges: the common
  // prefix is set atomically and only the remainder is typed, so a second drop costs one more repair rather
  // than a full re-roll, and the per-key delay is long enough for a loaded runner to keep up.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const current = await link.inputValue();
    if (current === jobLink) break;
    const { prefix, remainder } = typedRemainder(current, jobLink);
    await link.fill(prefix);
    await link.pressSequentially(remainder, { delay: 15 });
    await page.waitForTimeout(50);
  }
  await expect(link, "the job link field holds the link that was typed (#5168)").toHaveValue(jobLink);
  await link.blur();
  await page.getByPlaceholder(/One result/).fill(REASONS[0]);
  await page.getByPlaceholder(/Another result/).fill(REASONS[1]);
  await page.getByPlaceholder(/A third reason/).fill(REASONS[2]);
  return jobLink;
}

/** A tiny, structurally valid PDF the released upload checker accepts (UPLOAD_ACTIVE_CONTENT_CHECK). */
export const resumePdfBuffer = () => pdfFixture();

/** Attaches a tiny PDF resume through the composer's own file input. */
export async function attachResume(page: Page) {
  await page.locator("[data-skipwait-screen='ask'] input[type=file]").first().setInputFiles({
    name: "e2e-resume.pdf",
    mimeType: "application/pdf",
    buffer: resumePdfBuffer(),
  });
}

export function isAskPost(request: Request): boolean {
  return request.method() === "POST" && new URL(request.url()).pathname === "/api/company-referrals";
}

/** Presses Send ask and returns the POST body and the server's answer. */
export async function sendAsk(page: Page): Promise<{ body: Record<string, unknown>; status: number }> {
  const posted = page.waitForRequest(isAskPost);
  const answered = page.waitForResponse(response => isAskPost(response.request()));
  await page.getByRole("button", { name: "Send referral request" }).click();
  try {
    const body = JSON.parse((await posted).postData() ?? "{}") as Record<string, unknown>;
    const response = await answered;
    return { body, status: response.status() };
  } catch (error) {
    // ASK-send-tap-goes-somewhere (#5415): a tap that sends nothing leaves only an inline reason beside Send, so a
    // harness that just waits times out and learns nothing. Read it here and put the words in the failure.
    const mounts = await page.evaluate(() => (window as unknown as { __askComposerMounts?: number }).__askComposerMounts ?? null).catch(() => null);
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nNo ask request was sent. Beside Send the page says: ${await readSendProblem(page)}. Composer mounts on this page: ${mounts ?? "unknown"}`);
  }
}

/** What the composer says beside Send right now - the guidance line and the send error, in the page's own words. */
export async function readSendProblem(page: Page): Promise<string> {
  const parts: string[] = [];
  for (const id of ["ask-send-guidance", "ask-send-error"]) {
    const text = (await page.locator(`[data-testid="${id}"]`).first().textContent({ timeout: 2_000 }).catch(() => null))?.trim();
    if (text) parts.push(`${id}: "${text}"`);
  }
  return parts.length ? parts.join("; ") : "nothing (no guidance and no error were rendered)";
}

/** The send answers 200 or 201 depending on the path; anything else is a failed send. */
export function expectCreated(status: number) {
  expect(status, "the ask was created").toBeGreaterThanOrEqual(200);
  expect(status, "the ask was created").toBeLessThan(300);
}

/**
 * Dismisses the first-request "Where do you work now?" sheet when this release
 * offers it (BOTH_ROLES_PROMPT on), so unrelated journeys can continue past its
 * modal layer. Returns false when the sheet does not appear.
 */
export async function dismissBothRolesPromptIfShown(page: Page): Promise<boolean> {
  const sheet = page.getByTestId("both-roles-sheet");
  try {
    await sheet.waitFor({ state: "visible", timeout: 5_000 });
  } catch {
    return false;
  }
  const dismissed = page.waitForResponse(response => response.request().method() === "POST"
    && new URL(response.url()).pathname === BOTH_ROLES_PROMPT_DISMISS_PATH);
  await sheet.getByRole("button", { name: BOTH_ROLES_COPY.notNow, exact: true }).click();
  expect((await dismissed).status(), "dismissing the both-roles sheet").toBe(200);
  await expect(sheet).toHaveCount(0);
  return true;
}

/** A signed-in seeker sends one ask to acme.example from /ask. */
export async function seekerSendsAcmeAsk(context: BrowserContext): Promise<void> {
  await devSignIn(context);
  const page = await context.newPage();
  await page.goto("/ask");
  await writeAsk(page);
  await attachResume(page);
  const { status } = await sendAsk(page);
  expectCreated(status);
  await expect(page.getByText(`Referral request sent to ${REFERRER_COMPANY}.`)).toBeVisible();
  await page.close();
}

/** The shell's balance chip, read as the screen labels it ("2 referrals left", D-180, D-344). */
export async function readBalance(page: Page): Promise<number> {
  // GoalShell's pill: aria-label "<n> referrals left. Open plan details" (D-344; it said
  // "<n> credits available" before). The old wording still matches so a stale build reads too.
  const chip = page.getByRole("link", { name: /^\d+ (credits?|referrals?) (available|left)\b/i }).first();
  await expect(chip).toBeVisible();
  const value = Number((await chip.innerText()).match(/\d+/)?.[0]);
  expect(Number.isFinite(value)).toBeTruthy();
  return value;
}

/** The compose cost line names the amount deducted from the balance before Send. */
export function costLine(page: Page) {
  return page.getByText(/^Uses \d+ from your balance\b/i).first();
}

export async function quotedCost(page: Page): Promise<number> {
  const line = costLine(page);
  await expect(line).toBeVisible();
  return Number((await line.innerText()).match(/Uses (\d+)/i)?.[1]);
}
