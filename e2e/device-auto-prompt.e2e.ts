// D-510: the browser-owned saved-account prompt on seeker surfaces, journeyed against the
// real web app with a test Google client ID and Playwright's virtual authenticator.
// No production credential, real Google account or real secret is involved.
import type { BrowserContext, Page } from "playwright/test";
import { expect, test } from "./fixtures";

const AVAILABILITY = "**/api/auth/device-auto-prompt/availability";
const CEREMONY = "**/api/auth/one-tap/ceremony";
const VERIFY = "**/api/auth/one-tap/verify";
const GOOGLE_SCRIPT = "https://accounts.google.com/gsi/client";
const PASSKEY_OPTIONS = "**/api/auth/passkey/login/options";
const PASSKEY_VERIFY = "**/api/auth/passkey/login/verify";
const DISMISSAL_KEY = "skipwait-device-prompt-dismissed-v1";
const VISIT_KEY = "skipwait-device-prompt-visit-v1";

function bytesToBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function consentToEssentialCookies(context: BrowserContext) {
  await context.addInitScript(() => {
    try {
      if (!localStorage.getItem("skipwait:cookie-consent")) localStorage.setItem("skipwait:cookie-consent", "essential");
    } catch { /* storage blocked */ }
  });
}

async function routeAvailability(context: BrowserContext, enabled = true) {
  await context.route(AVAILABILITY, route => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ enabled }),
  }));
}

async function routeGoogleScript(context: BrowserContext, script: string) {
  let requests = 0;
  await context.route(GOOGLE_SCRIPT, route => {
    requests += 1;
    return route.fulfill({ status: 200, contentType: "application/javascript", body: script });
  });
  return () => requests;
}

const STORE_CONFIG_SCRIPT = `
window.__swOneTap = { config: null, listener: null, prompts: 0 };
window.google = { accounts: { id: {
  initialize: function (config) { window.__swOneTap.config = config; },
  prompt: function (listener) { window.__swOneTap.prompts += 1; window.__swOneTap.listener = listener; }
} } };
`;

const DISMISS_SCRIPT = `
window.google = { accounts: { id: {
  initialize: function () {},
  prompt: function (listener) { setTimeout(function () { listener({ isDismissedMoment: function () { return true; } }); }, 30); }
} } };
`;

async function waitForOneTapConfig(page: Page) {
  await page.waitForFunction(() => Boolean((window as unknown as { __swOneTap?: { config?: unknown } }).__swOneTap?.config), null, { timeout: 15_000 });
}

// GATE-one-tap-nonce (owner, 1 Jan 2027): the journeys below stub both the availability answer and the nonce, which is
// how they test the browser's side of One Tap without a Google account. That left one question nobody asked: can this
// server issue a nonce at all? Without this test the answer arrives only as a fifteen-second timeout in the journeys
// below, and a timeout reads as a broken prompt rather than as an environment that never had one. No stubs here.
test("D-510: the environment can issue a nonce, so the prompt is reachable at all", async ({ newContext, baseURL }) => {
  const origin = new URL(baseURL ?? "").origin;
  const context = await newContext();
  const availability = await context.request.get(`${origin}/api/auth/device-auto-prompt/availability`);
  expect(availability.status()).toBe(200);
  expect(await availability.json()).toMatchObject({ enabled: true, oneTap: true });
  // oneTap:true above is only a claim until a nonce comes back: the flag is what the page trusts before it asks, and the
  // ceremony is the thing that can actually fail.
  const ceremony = await context.request.post(`${origin}/api/auth/one-tap/ceremony`, {
    headers: { origin, "content-type": "application/json" },
    data: {},
  });
  expect(ceremony.status()).toBe(200);
  const issued = (await ceremony.json()) as { nonce?: string };
  expect(typeof issued.nonce).toBe("string");
  expect((issued.nonce ?? "").length).toBeGreaterThan(16);
});

test("D-510: first visit shows Google One Tap once and signs the seeker in", async ({ newContext, baseURL }) => {
  // ONE-TAP-phone-tap-first: a phone is a coarse pointer, not a width. setViewportSize alone leaves a desktop
  // Chromium reporting (pointer: fine), which is why this test could pass or fail without ever testing a phone.
  const context = await newContext({ hasTouch: true, isMobile: true });
  // The app decides "phone" from matchMedia("(pointer: coarse)"), and the emulation's answer to that query is not
  // something to rely on - the run that added hasTouch still fetched Google's script on arrival, which means the page
  // read a fine pointer. So the context also answers the query the app actually reads.
  await context.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes("pointer: coarse")
        ? ({ matches: true, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false } as MediaQueryList)
        : real(query);
  });
  await consentToEssentialCookies(context);
  await routeAvailability(context);
  const scriptRequests = await routeGoogleScript(context, STORE_CONFIG_SCRIPT);
  let ceremonyRequests = 0;
  await context.route(CEREMONY, route => {
    ceremonyRequests += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ nonce: "e2e-nonce-123" }) });
  });
  let verified: { credential?: string; returnTo?: string } | null = null;
  await context.route(VERIFY, route => {
    verified = route.request().postDataJSON() as { credential?: string; returnTo?: string };
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, redirectTo: "/explore" }) });
  });
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await waitForOneTapConfig(page);
  expect(scriptRequests()).toBe(1);
  expect(ceremonyRequests).toBe(1);
  // The desktop path with a stored answer still initializes once AND prompts once: the cookie-first layer must not
  // turn "wait for the answer" into "never prompt on a first visit".
  await page.waitForFunction(() => (window as unknown as { __swOneTap?: { prompts?: number } }).__swOneTap?.prompts === 1, null, { timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as { __swOneTap: { config: { nonce: string; client_id: string; use_fedcm_for_prompt: boolean; itp_support: boolean } } }).__swOneTap.config))
    // The client id comes from the bundle, not from the server: an image built without one never reaches initialize at
    // all, which is the failure this assertion names instead of leaving it to a timeout.
    .toMatchObject({ nonce: "e2e-nonce-123", client_id: expect.stringContaining(".apps.googleusercontent.com"), use_fedcm_for_prompt: true, itp_support: true });
  await page.evaluate(() => {
    const config = (window as unknown as { __swOneTap: { config: { callback: (response: { credential: string }) => void } } }).__swOneTap.config;
    config.callback({ credential: "e2e-google-credential" });
  });
  await page.waitForURL("**/explore", { timeout: 15_000 });
  expect(verified).toEqual({ credential: "e2e-google-credential", returnTo: "/explore" });
  expect(await page.evaluate(key => sessionStorage.getItem(key), VISIT_KEY)).toBe("1");
  // A reload in the same visit never starts the provider again.
  await page.reload();
  await page.waitForTimeout(600);
  expect(ceremonyRequests).toBe(1);
  expect(scriptRequests()).toBe(1);
});

// RETIRED, Issue #3148 (30 Dec 2026): this test used to assert that One Tap initialized while the cookie notice was
// still up - the Google script requested and a nonce configured with no consent stored. #3148 asked for that because
// the notice belongs to the landing page and can render after One Tap has its config, so initializing early was the
// only way to be sure the prompt was not lost to a race.
//
// The cookie-first layer replaces that guarantee rather than dropping it. The prompt is no longer initialized before
// the choice; it is re-armed on the consent-change event in the same tab, so it is sequenced after the answer instead
// of racing it. What #3148 was protecting against - a prompt lost because the notice arrived late - cannot happen to
// a prompt that starts on the answer.
//
// The reason it had to change: the defect being fixed is a Google surface rendering over something the visitor must
// tap first. On a phone at 390 the prompt sheet covered the hero search field and the notice's own buttons. A
// guarantee that the prompt appears under the notice is the guarantee that produced that overlap.
//
// This test keeps #3148's real subject and states it in the new order: quiet before the answer, and present after it
// in the same tab. The "after" half is not decoration - an absence-only test passes if the prompt is broken outright.
test("D-510: the prompt waits for the cookie answer, then appears in the same tab", async ({ newContext, baseURL }) => {
  const context = await newContext();
  // No stored consent: the first-visit cookie notice covers the page.
  await routeAvailability(context);
  const scriptRequests = await routeGoogleScript(context, STORE_CONFIG_SCRIPT);
  let ceremonyRequests = 0;
  await context.route(CEREMONY, route => {
    ceremonyRequests += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ nonce: "e2e-nonce-cookie" }) });
  });
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await expect(page.locator("[data-cookie-consent]").first()).toBeVisible();

  // Before the answer: nothing of Google's has been fetched and no nonce exists, so nothing can render over the notice.
  await page.waitForTimeout(800);
  expect(scriptRequests()).toBe(0);
  expect(ceremonyRequests).toBe(0);
  expect(await page.evaluate(() => Boolean((window as unknown as { __swOneTap?: { config?: unknown } }).__swOneTap?.config))).toBe(false);

  // The visitor answers the notice in this tab. The prompt is not lost by waiting: it starts on the answer.
  // Scope to the notice that is actually on screen: the landing can mount more than one notice variant, and a
  // hidden one is not clickable - the first attempt at this test waited out the whole test timeout on a hidden
  // button rather than failing on the behaviour, which is a test bug and not a product finding.
  const notice = page.locator("[data-cookie-consent]").filter({ visible: true }).first();
  await expect(notice).toBeVisible();
  await notice.getByRole("button").first().click();
  await waitForOneTapConfig(page);
  expect(scriptRequests()).toBe(1);
  expect(ceremonyRequests).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __swOneTap: { config: { nonce: string }; prompts: number } }).__swOneTap.prompts)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __swOneTap: { config: { nonce: string } } }).__swOneTap.config))
    .toMatchObject({ nonce: "e2e-nonce-cookie", client_id: expect.stringContaining(".apps.googleusercontent.com") });
});

test("D-510: a dismissed prompt stays quiet for 14 days on this device", async ({ newContext, baseURL }) => {
  const context = await newContext();
  await consentToEssentialCookies(context);
  await routeAvailability(context);
  await routeGoogleScript(context, DISMISS_SCRIPT);
  let ceremonyRequests = 0;
  await context.route(CEREMONY, route => {
    ceremonyRequests += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ nonce: "e2e-nonce-456" }) });
  });
  const page = await context.newPage();
  await page.goto(`${baseURL}/`);
  await page.waitForFunction(key => localStorage.getItem(key) !== null, DISMISSAL_KEY, { timeout: 15_000 });
  expect(ceremonyRequests).toBe(1);
  // A new tab is a new visit but keeps the device's localStorage dismissal.
  const secondTab = await context.newPage();
  await secondTab.goto(`${baseURL}/`);
  await secondTab.waitForTimeout(600);
  expect(ceremonyRequests).toBe(1);
  // After 14 days the prompt may show again.
  await secondTab.evaluate(key => localStorage.setItem(key, String(Date.now() - 15 * 86_400_000)), DISMISSAL_KEY);
  const thirdTab = await context.newPage();
  await thirdTab.goto(`${baseURL}/`);
  await expect.poll(() => ceremonyRequests, { timeout: 15_000 }).toBe(2);
});

test("D-510: a virtual-authenticator passkey signs the seeker in on arrival", async ({ newContext, baseURL }) => {
  test.skip(!baseURL?.includes("127.0.0.1") && !baseURL?.includes("localhost"), "virtual authenticator needs a loopback origin");
  // WebAuthn RP IDs must be domain names, so use localhost (which serves the same loopback app).
  const localOrigin = (baseURL ?? "").replace("127.0.0.1", "localhost");
  const context = await newContext();
  await consentToEssentialCookies(context);
  await routeAvailability(context);
  const googleScriptRequests = await routeGoogleScript(context, STORE_CONFIG_SCRIPT);
  // Issue #3148: a device with a saved passkey never asks for a Google nonce. Answering it as production
  // would (rather than the e2e server's unconfigured 503) makes a wrong choice show as a loaded script.
  let ceremonyRequests = 0;
  await context.route(CEREMONY, route => {
    ceremonyRequests += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ nonce: "e2e-nonce-passkey" }) });
  });
  let optionsRequests = 0;
  await context.route(PASSKEY_OPTIONS, route => {
    optionsRequests += 1;
    return route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ challenge: bytesToBase64url(crypto.getRandomValues(new Uint8Array(32))), rpId: "localhost", timeout: 60_000, userVerification: "preferred", allowCredentials: [], ceremonyId: 1 }),
    });
  });
  let assertion: Record<string, unknown> | null = null;
  await context.route(PASSKEY_VERIFY, route => {
    assertion = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true }) });
  });
  const page = await context.newPage();
  // Issue #3148: save the credential on a same-origin page that runs none of the app, so this setup
  // visit can never start a sign-in prompt of its own before the sign-in page opens.
  await page.goto(`${localOrigin}/api/health`);
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  // Create one discoverable credential for this origin, as a seeker who saved a passkey would have.
  await page.evaluate(async () => {
    const toBytes = (value: string) => {
      const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
      return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
    };
    const bytesToUrl = (bytes: Uint8Array) => {
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    };
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    void toBytes;
    void bytesToUrl;
    await navigator.credentials.create({
      publicKey: {
        rp: { id: "localhost", name: "skipwait.me" },
        user: { id: userId, name: "e2e.passkey@example.com", displayName: "E2E Passkey" },
        challenge,
        pubKeyCredParams: [{ alg: -7, type: "public-key" }],
        authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
        attestation: "none",
        timeout: 60_000,
      },
    });
  });
  // Simulate a returning device that remembers a saved passkey, then open the sign-in page
  // whose email field carries the browser's conditional passkey autofill.
  await page.evaluate(() => localStorage.setItem("skipwait_passkey_present_v1", "1"));
  await page.goto(`${localOrigin}/sign-in?intent=seeker`);
  await expect.poll(() => optionsRequests, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  await expect.poll(() => assertion, { timeout: 20_000 }).not.toBeNull();
  expect(assertion).toMatchObject({ type: "public-key", ceremonyId: 1 });
  expect((assertion as Record<string, unknown>).id).toEqual(expect.stringMatching(/\S/));
  expect((assertion as { response?: { signature?: string } }).response?.signature).toEqual(expect.stringMatching(/\S/));
  await page.waitForURL("**/explore", { timeout: 20_000 });
  expect(ceremonyRequests).toBe(0);
  expect(googleScriptRequests()).toBe(0);
});

// ONE-TAP-phone-tap-first (2 Jan 2027, owner): on a phone the prompt appeared on its own and sat over the hero search
// field until dismissed, so on a phone it now waits for the visitor to tap Sign in. Desktop keeps the automatic
// prompt. Both halves are asserted: an absence-only test passes if the prompt is broken outright.
test("ONE-TAP-phone-tap-first: a phone first paint asks for no prompt, and the Sign in tap starts it", async ({ newContext, baseURL }) => {
  const context = await newContext();
  await consentToEssentialCookies(context);
  await routeAvailability(context);
  const scriptRequests = await routeGoogleScript(context, STORE_CONFIG_SCRIPT);
  let ceremonyRequests = 0;
  await context.route(CEREMONY, route => {
    ceremonyRequests += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ nonce: "e2e-nonce-phone" }) });
  });
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseURL}/`);
  // The search field is on the first paint, uncovered: nothing of Google's was fetched, so nothing can sit over it.
  await expect(page.locator('[data-testid="landing-bar-input"]')).toBeVisible();
  await page.waitForTimeout(2_000);
  // Evidence before the assertion: what the page itself saw. A failure here has twice said "a script was fetched"
  // without saying whether the app attempted a prompt or a fine pointer slipped through, and this run should say which.
  console.log("[one-tap-phone]", JSON.stringify(await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    coarse: window.matchMedia("(pointer: coarse)").matches,
    config: Boolean((window as unknown as { __swOneTap?: { config?: unknown } }).__swOneTap?.config),
    prompts: (window as unknown as { __swOneTap?: { prompts?: number } }).__swOneTap?.prompts ?? 0,
  }))));
  expect(scriptRequests()).toBe(0);
  expect(ceremonyRequests).toBe(0);
  expect(await page.evaluate(() => Boolean((window as unknown as { __swOneTap?: { config?: unknown } }).__swOneTap?.config))).toBe(false);
  // The visitor asks to sign in; the prompt starts on the page that tap opens, in the same visit.
  await page.locator('a[href^="/sign-in"]').first().click();
  await waitForOneTapConfig(page);
  expect(scriptRequests()).toBe(1);
  expect(ceremonyRequests).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __swOneTap: { config: { nonce: string }; prompts: number } }).__swOneTap.config))
    .toMatchObject({ nonce: "e2e-nonce-phone", client_id: expect.stringContaining(".apps.googleusercontent.com") });
  expect(await page.evaluate(() => (window as unknown as { __swOneTap: { prompts: number } }).__swOneTap.prompts)).toBe(1);
});
