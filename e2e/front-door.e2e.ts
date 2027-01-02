// Front-door journey (owner, 21 Dec 2026). Split out of the long mobile real-api journey, which was failing the
// release gate on the landing-to-search transition: that journey walked the landing and then did three minutes of
// work, so a slow bundle at the front door took all of it down. This one covers the transition and nothing else, and
// it asserts the destination - the search route and a visible search input on it - so the split cannot quietly turn
// the flaky assertion into an assertion nobody makes.
import { expect, test } from "./fixtures";

// GATE-origin-follows-base (1 Jan 2027): the gate runs the journeys through a proxy and passes that proxy as
// E2E_BASE_URL, so the page's origin is the proxy's, not the container's port. Pinning the container port here made
// this file's isolate() abort every request as blockedbyclient - ten failures in run 53083851124 that measured this
// constant rather than the site. The order matches e2e/playwright.config.ts: the external base first, then the port.
const ORIGIN = process.env.E2E_BASE_URL || `http://127.0.0.1:${process.env.E2E_PORT || 3100}`;

test("signed-out front door: the landing search lands on the search screen 390x664", async ({ context, page }, info) => {
  test.setTimeout(60_000);
  context.setDefaultNavigationTimeout(45_000);
  await page.setViewportSize({ width: 390, height: 664 });
  // The same isolation the mobile journey uses: this page talks to the app under test and nothing else.
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    return route.continue();
  });

  await page.goto("/");
  // The prerendered crawler snapshot carries its own input; React's first commit replaces it and drops anything
  // typed into the snapshot. Wait for the snapshot to be gone before typing (the 21 Dec flake).
  await expect(page.getByTestId("landing-bar-tabs")).toHaveCount(0);
  await expect(page.locator("[data-skipwait-snapshot]")).toHaveCount(0);
  const field = page.getByRole("textbox", { name: "Job title or job link", exact: true });
  await field.fill("acme.example");
  await field.press("Enter");

  // The assertion this journey exists for: the transition completes and the search screen is really there.
  await expect(page).toHaveURL(/\/explore(\?|$)/, { timeout: 20_000 });
  await expect(page.getByTestId("goal-search-input")).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: info.outputPath("front-door-390.png") });
});
