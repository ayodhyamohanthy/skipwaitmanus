import express from "express";
import request from "supertest";
import { registerBandedCheckoutRoutes } from "../server/bandedCheckoutRoutes";
import { DEMO_TEST_BILLING_EMAIL } from "../server/demoTestBilling";
import { devSignIn, expect, test } from "./fixtures";

const offer = "/api/chargebee/banded/offer";

for (const width of [1280, 390]) {
  test(`#4920: missing demo billing leaves My referrals usable at ${width}px`, async ({ page, context, breakage }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await devSignIn(context);

    // Only the offer handler sees the D-393 identity. The shared server has placeholder TEST keys.
    const app = express();
    const forbidden = (): never => {
      breakage.push("Unavailable demo offer attempted a database or checkout operation");
      throw new Error("Unexpected billing access");
    };
    registerBandedCheckoutRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 9, email: DEMO_TEST_BILLING_EMAIL } }),
      checkout: {
        salesEnabled: () => true,
        credentials: forbidden, membership: forbidden, foundingPlacesLeft: forbidden,
        reserveFoundingPlace: forbidden, releaseFoundingPlace: forbidden,
        lookupItemPrice: forbidden, createPlanPage: forbidden, createReferralPage: forbidden,
      },
      createSubscriptionIntent: forbidden,
    });

    const saved = ["DEMO_TEST_BILLING_ENABLED", "CHARGEBEE_SITE", "CHARGEBEE_API_KEY"].map(key => [key, process.env[key]] as const);
    try {
      process.env.DEMO_TEST_BILLING_ENABLED = "true";
      delete process.env.CHARGEBEE_SITE;
      delete process.env.CHARGEBEE_API_KEY;
      await page.route("**/api/chargebee/banded/**", async route => {
        if (route.request().method() !== "GET" || new URL(route.request().url()).pathname !== offer) {
          breakage.push("Unexpected banded checkout request");
          return route.abort();
        }
        const result = await request(app).get(offer);
        await route.fulfill({ status: result.status, body: result.text, contentType: result.type,
          headers: { "cache-control": result.get("cache-control") ?? "" } });
      });

      const response = page.waitForResponse(offer);
      await page.goto("/requests");
      const received = await response;
      expect(received.status()).toBe(200);
      expect(received.headers()["cache-control"]).toBe("private, no-store");
      expect(await received.json()).toEqual({ onSale: false });

      const next = page.getByRole("region", { name: "Your next step" }).getByRole("link", { name: "Find a company" });
      await expect(next).toBeVisible();
      await expect(page.getByTestId("goal-claim-offer-button")).toHaveCount(0);
      await testInfo.attach(`requests-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      await next.click();
      await expect(page).toHaveURL("/explore");
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
}
