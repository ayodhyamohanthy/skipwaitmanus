// #4769: with GET /api/chargebee/banded/offer slow, /plans lost its only route
// to a cart. The fix is e2928d20b ("fix(plans): a buyer reaches the cart even
// when the availability check is slow"); the build that shows the failure is its
// parent, 470d1f09c.
//
// What the parent build does, read from its own source at 470d1f09c: while the
// offer is in flight BandedPlanAction returns early with "Checking whether this
// plan is on sale…" and no button at all, and after BANDED_OFFER_TIMEOUT_MS
// (20 s there) it returns the timeout sentence with a single "Try again"
// button. Either way the card carries no Claim, Buy or Apply, so the page has no
// route to a cart.
//
// The journeys below assert the fixed behaviour: a purchase control is present
// and enabled while the answer is still outstanding, at 390 and at desktop, both
// when the answer is held and when the request is aborted. Run against the
// parent commit they fail, and that failure is the proof the harness catches the
// bug. The env-gated journey at the bottom is the mirror image: it asserts the
// parent's own symptom (the timeout sentence present, no purchase control), so a
// run on the parent can say "this build really does exhibit #4769" instead of
// inferring it from a red test.
//
// What this does NOT cover, written down so a pass is never read as more than it is:
// - no real Chargebee call: the offer answer is the test server's own, never the provider's;
// - the stall is simulated at the network layer (the answer is held, or aborted), not by the
//   server actually being slow, so a server-side timeout or a pool exhaustion is out of scope;
// - the assertion is that a purchase control is visible and enabled while the check is
//   outstanding, not that a cart completes or that money moves;
// - it looks for the copy in client/src/components/plans/bandedSales.ts
//   ("The plan check didn’t answer in time. Try again.", typographic apostrophe); if that
//   sentence changes, the regex has to change with it or the broken-build journey goes blind.
// A green run means "the page still offers a route to a cart when the answer is late".
// It does not mean "the payment path works under load".
import { devSignIn, expect, test } from "./fixtures";
import { holdRoutes, offerStillPending, heldRoutesFromEnv, DEFAULT_SLOW_ROUTE_DELAY_MS } from "./support/slowRoutes";

const OFFER_PATH = "/api/chargebee/banded/offer";
const TIMEOUT_SENTENCE = /didn.t answer in time/i;
// The plan card's own actions (BandedPlanAction): Claim/Buy on the two priced
// plans, Apply on the by-application one. Deliberately narrow: a bare /Upgrade/
// or /Buy/ matches app chrome and would make this pass on a build that has no
// route to a cart at all.
const PLAN_ACTION = /^(Claim|Buy)\s+(Early to Mid|Mid to Senior)$/i;
const APPLY_ACTION = /^Apply$/i;

function purchaseActions(page: import("playwright/test").Page) {
  return page.getByRole("button", { name: PLAN_ACTION }).or(page.getByRole("link", { name: APPLY_ACTION }));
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

// The mirror image, and the reason a red run above can be trusted. Only the
// pre-fix job sets E2E_EXPECT_BROKEN=1, because only a build without the fix
// should show this. The answer is held well past the build's own deadline, so
// the sentence the user saw is on screen while the request is still open.
test("the pre-fix build shows the timeout sentence and no purchase control", async ({ context, page }) => {
  test.skip(process.env.E2E_EXPECT_BROKEN !== "1", "only the pre-fix job asserts the broken symptom");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await devSignIn(context);
  await holdRoutes(page, [{ path: OFFER_PATH, delayMs: 45_000 }]);

  const offerRequested = page.waitForRequest(request => request.url().includes(OFFER_PATH), { timeout: 20_000 });
  await page.goto("/plans");
  await offerRequested;

  // The sentence shows in the top banner and under each plan card, so it is
  // present several times on the broken page: assert the first, not a single match.
  await expect(page.getByText(TIMEOUT_SENTENCE).first(), "the page says the plan check did not answer in time").toBeVisible({ timeout: 35_000 });
  await expect(purchaseActions(page), "the page has no route to a cart").toHaveCount(0);
});
