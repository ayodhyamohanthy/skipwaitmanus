// AUTH-one-tap-pay-release sandbox proof (D-095 item 1, D-393, D-481, D-766).
// Runs against the built branch bundle and an isolated local MySQL database with the
// dev-auth plane on. Only the provider boundaries are simulated: the email-code send/verify
// routes and the WorkOS social redirect. The session is a genuine local dev-auth session.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const origin = process.env.ONE_TAP_ORIGIN || "http://127.0.0.1:3145";
const mode = process.env.ONE_TAP_MODE === "off" ? "off" : "on";
const outDir = process.env.ONE_TAP_CAPTURE_DIR || "design/goal-ui/captures/one-tap-pay-signin-release";
const offDir = join(outDir, "off");
mkdirSync(mode === "off" ? offDir : outDir, { recursive: true });
const dir = mode === "off" ? offDir : outDir;

const PENDING_SEARCH = "?role=job_seeker&payment=pending&plan=mid&quantity=7&currency=INR&source=balance";
const PENDING_URL = `/premium${PENDING_SEARCH}`;
const ASK_RETURN = "/ask?company=acme&jobUrl=https%3A%2F%2Fjobs.ashbyhq.com%2Facme%2F1";
const EXPLORE_RETURN = "/explore/acme?open=1";
const SETTINGS_RETURN = "/settings?section=privacy";
const PASSKEY_RETURN = "/sign-in?passkeys=manage";

function expect(ok, label, extra = "") {
  if (!ok) throw new Error(`PROOF FAIL: ${label}${extra ? ` (${extra})` : ""}`);
}

async function devSignIn(context, email) {
  const response = await context.request.post(`${origin}/api/dev-auth/login`, { data: { name: "One Tap Sandbox Seeker", email } });
  expect(response.ok(), "local dev-auth sign-in", String(response.status()));
}

async function routeCodeAuth(context, email) {
  await context.route("**/api/auth/workos/email-code/send", route => route.fulfill({ json: { sent: true } }));
  await context.route("**/api/auth/workos/email-code/verify", async route => {
    await devSignIn(context, email);
    await route.fulfill({ json: { signedIn: true } });
  });
}

async function routeGoogleAuth(context, email) {
  const seen = [];
  await context.route("**/api/auth/workos/sign-in*", async route => {
    const url = new URL(route.request().url());
    const returnTo = url.searchParams.get("returnTo") || "";
    seen.push({ provider: url.searchParams.get("provider"), returnTo });
    await devSignIn(context, email);
    await route.fulfill({ status: 302, headers: { location: new URL(returnTo, origin).href } });
  });
  return seen;
}

async function chooseSeekerIfCompact(page) {
  const compactRole = page.getByRole("button", { name: /I want a referral/ });
  const email = page.locator("#seeker-email");
  await Promise.race([
    compactRole.waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined),
    email.waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined),
  ]);
  if (await compactRole.isVisible().catch(() => false)) await compactRole.click();
}

function pathAndSearch(page) {
  const url = new URL(page.url());
  return `${url.pathname}${url.search}`;
}

async function finishSignIn(page, destination) {
  for (let step = 0; step < 6 && pathAndSearch(page) !== destination; step += 1) {
    const notNow = page.getByRole("button", { name: "Not now", exact: true }).first();
    const continueButton = page.getByRole("button", { name: "Continue", exact: true }).first();
    await Promise.race([
      notNow.waitFor({ state: "visible", timeout: 15_000 }).catch(() => undefined),
      continueButton.waitFor({ state: "visible", timeout: 15_000 }).catch(() => undefined),
      page.waitForURL(url => `${url.pathname}${url.search}` === destination, { timeout: 15_000 }).catch(() => undefined),
    ]);
    if (pathAndSearch(page) === destination) return;
    if (await notNow.isVisible().catch(() => false)) await notNow.click();
    else if (await continueButton.isVisible().catch(() => false)) await continueButton.click();
    else await page.waitForTimeout(200);
  }
  expect(pathAndSearch(page) === destination, `landed on ${destination}`, page.url());
}

async function signInWithCode(page, context, email) {
  await chooseSeekerIfCompact(page);
  const emailInput = page.locator("#seeker-email");
  await emailInput.waitFor({ timeout: 20_000 });
  await emailInput.fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link", exact: true }).click();
  const codeInput = page.locator("#seeker-email-code-input");
  await codeInput.waitFor({ timeout: 20_000 });
  await codeInput.fill("123456");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function signInWithGoogle(page, context, email) {
  await chooseSeekerIfCompact(page);
  await page.getByRole("button", { name: "Continue with Google", exact: true }).click();
}

async function capture(page, name) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: join(dir, name), fullPage: true, animations: "disabled" });
}

async function metrics(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return { overflow, axeViolations: axe.violations.map(v => `${v.id}: ${v.nodes.length}`) };
}

const RECOVERY = {
  credited: { text: "5 referral requests are ready.", button: "Use my referral requests", href: "/request" },
  requires_review: { text: "This payment needs a review.", button: "Get help with this payment", href: "/support" },
  error: { text: "We could not confirm this payment.", button: "Get help with this payment", href: "/support" },
  missing: { text: "This browser has no matching checkout to confirm.", button: "Get help with this payment", href: "/support" },
};

async function premiumJourney(browser, { width, height, method, state, captureShots }) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "en-US" });
  const email = `onetap.${method}.${state}.${width}.${Date.now()}@example.com`;
  const stored = state !== "missing";
  await context.addInitScript(({ stored }) => {
    try {
      if (stored && !sessionStorage.getItem("skipwait.pending-chargebee-checkout")) {
        sessionStorage.setItem("skipwait.pending-chargebee-checkout", JSON.stringify({ hostedPageId: "hp-sandbox-onetap", role: "job_seeker" }));
      }
    } catch { /* storage restricted */ }
  }, { stored });
  const requests = [];
  context.on("request", request => requests.push({ method: request.method(), url: request.url() }));
  await context.route("**/api/chargebee/credit-recovery", route => {
    if (state === "credited") return route.fulfill({ json: { status: "credited", tokenCount: 5, summary: { totalAvailable: 5, ledger: { buckets: { purchased: 5 } } } } });
    if (state === "requires_review") return route.fulfill({ json: { status: "requires_review" } });
    if (state === "error") return route.fulfill({ status: 503, json: { error: "unavailable" } });
    return route.continue();
  });
  let googleSeen = [];
  if (method === "code") await routeCodeAuth(context, email);
  else googleSeen = await routeGoogleAuth(context, email);

  const page = await context.newPage();
  await page.goto(`${origin}${PENDING_URL}`, { waitUntil: "domcontentloaded" });
  await page.getByText("Sign in to confirm your payment.", { exact: true }).waitFor({ timeout: 25_000 });
  const signInButton = page.getByRole("button", { name: "Sign in to confirm payment", exact: true });
  await signInButton.waitFor({ timeout: 10_000 });
  if (captureShots && state === "credited") await capture(page, `premium-pending-signed-out-${width}.png`);

  await signInButton.click();
  await page.waitForURL(url => url.pathname === "/sign-in", { timeout: 20_000 });
  const signInUrl = new URL(page.url());
  expect(signInUrl.searchParams.get("returnTo") === PENDING_URL, "sign-in asked to return to the same /premium search", signInUrl.search);
  await page.locator('[data-skipwait-screen="sign-in"]').waitFor({ timeout: 20_000 });
  if (captureShots && state === "credited") await capture(page, `signin-return-to-premium-${width}.png`);

  if (method === "code") await signInWithCode(page, context, email);
  else await signInWithGoogle(page, context, email);
  await finishSignIn(page, PENDING_URL);

  const landed = new URL(page.url());
  expect(landed.pathname === "/premium" && landed.search === PENDING_SEARCH, "returned to the same /premium search with the pack kept", `${landed.pathname}${landed.search}`);
  const expected = RECOVERY[state];
  await page.getByText(expected.text, { exact: true }).waitFor({ timeout: 25_000 });
  const action = page.getByRole("link", { name: expected.button, exact: true });
  await action.waitFor({ timeout: 10_000 });
  const actionHref = await action.getAttribute("href");
  expect(actionHref === expected.href, `${state} action href`, String(actionHref));
  expect(!requests.some(r => new URL(r.url).pathname === "/api/chargebee/checkout"), "signing in never starts a second purchase");
  expect(!requests.some(r => {
    const host = new URL(r.url).hostname;
    return host === "chargebee.com" || host.endsWith(".chargebee.com");
  }), "no hosted checkout was opened");
  const recoveryCalls = requests.filter(r => r.url.includes("/api/chargebee/credit-recovery")).length;
  if (state === "missing") expect(recoveryCalls === 0, "missing state makes no recovery call", String(recoveryCalls));
  else expect(recoveryCalls >= 1, "recovery called after sign-in", String(recoveryCalls));
  if (state === "credited") {
    const storedAfter = await page.evaluate(() => sessionStorage.getItem("skipwait.pending-chargebee-checkout"));
    expect(storedAfter === null, "credited recovery clears the stored checkout", String(storedAfter));
  }
  if (method === "google") {
    expect(googleSeen.length === 1, "one Google redirect", String(googleSeen.length));
    expect(googleSeen[0].provider === "google", "google provider", String(googleSeen[0].provider));
    const completion = new URL(googleSeen[0].returnTo, origin);
    const returned = completion.pathname === "/sign-in" ? completion.searchParams.get("returnTo") : googleSeen[0].returnTo;
    expect(returned === PENDING_URL, "Google returnTo keeps the /premium search", String(returned));
  }
  const shot = captureShots ? `premium-return-${state}-${method}-${width}.png` : null;
  if (shot) await capture(page, shot);
  const measured = state === "credited" ? await metrics(page) : { overflow: null, axeViolations: [] };
  await context.close();
  return { width, height, method, state, landed: `${landed.pathname}${landed.search}`, recoveryCalls, shot, ...measured };
}

async function otherReturnJourney(browser, { width, height, method, returnTo, expected, label, captureShots }) {
  const context = await browser.newContext({ viewport: { width, height }, locale: "en-US" });
  const email = `onetap.other.${label}.${method}.${width}.${Date.now()}@example.com`;
  const requests = [];
  context.on("request", request => requests.push({ method: request.method(), url: request.url() }));
  if (method === "code") await routeCodeAuth(context, email);
  else await routeGoogleAuth(context, email);
  const page = await context.newPage();
  await page.goto(`${origin}/sign-in?returnTo=${encodeURIComponent(returnTo)}`, { waitUntil: "domcontentloaded" });
  if (method === "code") await signInWithCode(page, context, email);
  else await signInWithGoogle(page, context, email);
  await finishSignIn(page, expected);
  const landed = new URL(page.url());
  const actual = `${landed.pathname}${landed.search}`;
  expect(actual === expected, `${label} return kept`, actual);
  if (label === "passkey") {
    await page.getByRole("heading", { name: "Manage your saved passkeys.", exact: true }).waitFor({ timeout: 15_000 });
  }
  if (label === "ask") await page.locator('[data-skipwait-screen="ask"]').waitFor({ timeout: 20_000 });
  expect(!requests.some(r => new URL(r.url).pathname === "/api/chargebee/checkout"), `${label} starts no purchase`);
  const shot = captureShots ? `return-${label}-${method}-${width}.png` : null;
  if (shot) await capture(page, shot);
  await context.close();
  return { width, height, method, label, requested: returnTo, landed: actual, shot };
}

const browser = await chromium.launch();
const results = { mode, origin, startedAt: new Date().toISOString(), premium: [], otherReturns: [], offFallback: null };

try {
  if (mode === "on") {
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      results.premium.push(await premiumJourney(browser, { width, height, method: "code", state: "credited", captureShots: true }));
      results.premium.push(await premiumJourney(browser, { width, height, method: "google", state: "credited", captureShots: true }));
    }
    for (const state of ["requires_review", "error", "missing"]) {
      results.premium.push(await premiumJourney(browser, { width: 390, height: 844, method: "code", state, captureShots: true }));
    }
    results.premium.push(await premiumJourney(browser, { width: 1280, height: 900, method: "code", state: "requires_review", captureShots: true }));

    for (const [width, height] of [[1280, 900], [390, 844]]) {
      results.otherReturns.push(await otherReturnJourney(browser, { width, height, method: "code", returnTo: ASK_RETURN, expected: ASK_RETURN, label: "ask", captureShots: width === 390 }));
      results.otherReturns.push(await otherReturnJourney(browser, { width, height, method: "google", returnTo: EXPLORE_RETURN, expected: EXPLORE_RETURN, label: "explore", captureShots: false }));
      results.otherReturns.push(await otherReturnJourney(browser, { width, height, method: "code", returnTo: PASSKEY_RETURN, expected: PASSKEY_RETURN, label: "passkey", captureShots: false }));
      results.otherReturns.push(await otherReturnJourney(browser, { width, height, method: "code", returnTo: SETTINGS_RETURN, expected: SETTINGS_RETURN, label: "settings", captureShots: false }));
    }
  } else {
    // Rollback state: the flag is off, so a pending /premium payment returns to /explore while every other return is unchanged.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" });
    const email = `onetap.off.${Date.now()}@example.com`;
    await context.addInitScript(() => {
      try { sessionStorage.setItem("skipwait.pending-chargebee-checkout", JSON.stringify({ hostedPageId: "hp-sandbox-onetap", role: "job_seeker" })); } catch { /* storage restricted */ }
    });
    await routeCodeAuth(context, email);
    const page = await context.newPage();
    await page.goto(`${origin}${PENDING_URL}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Sign in to confirm your payment.", { exact: true }).waitFor({ timeout: 25_000 });
    await page.getByRole("button", { name: "Sign in to confirm payment", exact: true }).click();
    await page.waitForURL(url => url.pathname === "/sign-in", { timeout: 20_000 });
    await signInWithCode(page, context, email);
    await finishSignIn(page, "/explore");
    const landed = new URL(page.url());
    expect(landed.pathname === "/explore", "flag off: pending /premium falls back to /explore", `${landed.pathname}${landed.search}`);
    await page.locator('[data-skipwait-screen="find-a-referral"]').waitFor({ timeout: 20_000 });
    await capture(page, "off-premium-falls-back-to-explore-390.png");
    await context.close();
    results.offFallback = { landed: `${landed.pathname}${landed.search}`, shot: "off-premium-falls-back-to-explore-390.png" };
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      results.otherReturns.push(await otherReturnJourney(browser, { width, height, method: "code", returnTo: ASK_RETURN, expected: ASK_RETURN, label: "ask", captureShots: false }));
      results.otherReturns.push(await otherReturnJourney(browser, { width, height, method: "code", returnTo: SETTINGS_RETURN, expected: SETTINGS_RETURN, label: "settings", captureShots: false }));
    }
  }
  results.finishedAt = new Date().toISOString();
  writeFileSync(join(dir, mode === "off" ? "proof-off.json" : "proof.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
