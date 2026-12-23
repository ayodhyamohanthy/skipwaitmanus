// #4769: /plans must keep a route to a cart while the plan availability check is
// slow. On 22 Dec 2026 the offer request stalled at 20 s and the page showed
// "The plan check didn't answer in time" with no Claim button at all, so a
// visitor could not reach a cart. This journey holds the offer answer for
// E2E_SLOW_ROUTE_DELAY_MS (20 s by default) and asserts the purchase control is
// present and actionable while that answer is still outstanding, at 390 and at
// desktop.
//
// With the fix absent this fails twice over: no purchase control renders, and
// the timeout sentence appears. That is the negative the spec is built to catch.
// What this does NOT cover, written down so a pass is never read as more than it is:
// - no real Chargebee call: the offer answer is the test server's own, never the provider's;
// - the stall is simulated at the network layer (the route answer is held), not by the server
//   actually being slow, so a server-side timeout or a pool exhaustion is out of scope;
// - the assertion is that a purchase control is visible and enabled while the check is
//   outstanding, not that a cart completes or that money moves.
// A green run means "the page still offers a route to a cart when the answer is late".
// It does not mean "the payment path works under load".
import { devSignIn, expect, test } from "./fixtures";
import { holdRoutes, offerStillPending, heldRoutesFromEnv, DEFAULT_SLOW_ROUTE_DELAY_MS } from "./support/slowRoutes";

const OFFER_PATH = "/api/chargebee/banded/offer";
const TIMEOUT_SENTENCE = /didn.t answer in time|plan check didn.t answer/i;
// The purchase control the page offers for a plan: Claim on the referrer-plan
// cards, Apply for a by-application plan, and the newer plans screen's buy or
// upgrade action. Any one of them is a route to a cart.
const PURCHASE_ACTION = /^(Claim|Apply|Buy|Upgrade|Start with)/i;

function purchaseActions(page: import("playwright/test").Page) {
  return page.getByRole("button", { name: PURCHASE_ACTION }).or(page.getByRole("link", { name: PURCHASE_ACTION }));
}

for (const viewport of [{ name: "390", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }]) {
  test(`a slow plan check still leaves a route to a cart at ${viewport.name}`, async ({ context, page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await devSignIn(context);
    const delayMs = Number(process.env.E2E_SLOW_ROUTE_DELAY_MS) > 0 ? Number(process.env.E2E_SLOW_ROUTE_DELAY_MS) : DEFAULT_SLOW_ROUTE_DELAY_MS;
    await holdRoutes(page, [{ path: OFFER_PATH, delayMs }]);

    // The offer request is what makes this the plans screen whose answer is late;
    // waiting for it avoids presuming any heading text.
    const offerRequested = page.waitForRequest(request => request.url().includes(OFFER_PATH), { timeout: 20_000 });
    await page.goto("/plans");
    await offerRequested;

    // Assert while the offer is genuinely still outstanding, not after it lands.
    expect(await offerStillPending(page, OFFER_PATH), "the offer answer is still outstanding").toBe(true);
    const action = purchaseActions(page).first();
    await expect(action, "a route to a cart is present while the check is slow").toBeVisible({ timeout: 15_000 });
    await expect(action).toBeEnabled();
    await expect(page.getByText(TIMEOUT_SENTENCE)).toHaveCount(0);
  });
}

// The other half of the report: the offer request never answered at all (20.0 s and 20.1 s
// with no response). A page that only survives a late success is still broken for a user
// whose request fails, so this asserts the same outcome when the request is aborted.
for (const viewport of [{ name: "390", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 900 }]) {
  test(`a failed plan check still leaves a route to a cart at ${viewport.name}`, async ({ context, page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await devSignIn(context);
    await holdRoutes(page, [{ path: OFFER_PATH, delayMs: 0, mode: "abort" }]);

    const offerRequested = page.waitForRequest(request => request.url().includes(OFFER_PATH), { timeout: 20_000 });
    await page.goto("/plans");
    await offerRequested;

    const action = purchaseActions(page).first();
    await expect(action, "a route to a cart is present when the check fails").toBeVisible({ timeout: 15_000 });
    await expect(action).toBeEnabled();
    await expect(page.getByText(TIMEOUT_SENTENCE)).toHaveCount(0);
  });
}

test("the environment can ask for held routes without editing this spec", async ({ context, page }) => {
  await devSignIn(context);
  const routes = heldRoutesFromEnv();
  expect(Array.isArray(routes)).toBe(true);
  await holdRoutes(page, routes);
  const offerRequested = page.waitForRequest(request => request.url().includes(OFFER_PATH), { timeout: 20_000 });
  await page.goto("/plans");
  await offerRequested;
  await expect(page.locator("main")).toBeVisible();
});
