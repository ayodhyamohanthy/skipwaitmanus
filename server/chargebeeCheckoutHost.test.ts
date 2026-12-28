import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chargebeePublicHost, isLiveBillingRuntime, publicCheckoutUrl, testChargebeeSite } from "./chargebeeCheckoutHost";

// The rewrite is the LIVE runtime's job (see the cases at the end of this file), so these cases state
// the runtime they mean rather than relying on the test process's own BILLING_ENV.
const originalBillingEnv = process.env.BILLING_ENV;
beforeAll(() => { process.env.BILLING_ENV = "live"; });
afterAll(() => { if (originalBillingEnv === undefined) delete process.env.BILLING_ENV; else process.env.BILLING_ENV = originalBillingEnv; });

describe("publicCheckoutUrl", () => {
  it("moves a live Chargebee hosted page onto the public billing host", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/2cRssxeXY7uSM7i8TRlre8323Rk2vn7k/cart";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me")).toBe(
      "https://billing.skipwait.me/pages/v4/2cRssxeXY7uSM7i8TRlre8323Rk2vn7k/cart",
    );
  });

  it("keeps the query string, which carries the pass-through content", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout?pass_thru_content=abc123&locale=es";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me")).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout?pass_thru_content=abc123&locale=es",
    );
  });

  it("rewrites the test site too, so QA never opens the raw provider origin", () => {
    expect(publicCheckoutUrl("https://skipwait-test.chargebee.com/pages/v4/hp_test/checkout", "billing.skipwait.me")).toBe(
      "https://billing.skipwait.me/pages/v4/hp_test/checkout",
    );
  });

  it("leaves an already-public URL exactly as it was", () => {
    const raw = "https://billing.skipwait.me/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me")).toBe(raw);
  });

  it("never rewrites a host that is not Chargebee's", () => {
    const raw = "https://checkout.stripe.com/pay/cs_test_123";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me")).toBe(raw);
  });

  it("never rewrites a lookalike host that merely mentions chargebee", () => {
    const raw = "https://chargebee.com.evil.example/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me")).toBe(raw);
  });

  it("leaves plain-http and unparseable values alone", () => {
    expect(publicCheckoutUrl("http://skipwait.chargebee.com/pages/v4/hp_1", "billing.skipwait.me")).toBe(
      "http://skipwait.chargebee.com/pages/v4/hp_1",
    );
    expect(publicCheckoutUrl("not-a-url", "billing.skipwait.me")).toBe("not-a-url");
  });

  it("drops a provider port so the custom domain's own TLS port applies", () => {
    expect(publicCheckoutUrl("https://skipwait.chargebee.com:443/pages/v4/hp_1/checkout", "billing.skipwait.me")).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
  });
});

describe("chargebeePublicHost", () => {
  it("defaults to the custom domain Chargebee accepted", () => {
    expect(chargebeePublicHost({})).toBe("billing.skipwait.me");
  });

  it("honours an explicit override and ignores blank values", () => {
    expect(chargebeePublicHost({ CHARGEBEE_PUBLIC_CHECKOUT_HOST: "pay.example.com" })).toBe("pay.example.com");
    expect(chargebeePublicHost({ CHARGEBEE_PUBLIC_CHECKOUT_HOST: "   " })).toBe("billing.skipwait.me");
  });
});

describe("publicCheckoutUrl on the test runtime", () => {
  it("keeps the test site's own host, because the public billing host fronts live only", () => {
    // billing.skipwait.me is a CNAME to the LIVE site, so a test page id rewritten onto it is a page
    // that cannot render: the demo checkout was handed exactly that URL.
    const raw = "https://skipwait-test.chargebee.com/pages/v4/hp_test/checkout?pass_thru_content=abc123";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", false)).toBe(raw);
  });

  it("keeps a live-looking host too, because the decision is the runtime's, not the URL's", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", false)).toBe(raw);
  });
});

describe("publicCheckoutUrl on a live runtime that is handed an unpredicted host", () => {
  it("still rewrites every Chargebee host, so a live checkout cannot silently stop being rewritten", () => {
    expect(publicCheckoutUrl("https://skipwait-eu.chargebee.com/pages/v4/hp_1/checkout", "billing.skipwait.me", true)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
    expect(publicCheckoutUrl("https://chargebee.com/pages/v4/hp_1/checkout", "billing.skipwait.me", true)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
  });
});

describe("isLiveBillingRuntime", () => {
  it("reads BILLING_ENV, the selector the rest of billing uses", () => {
    expect(isLiveBillingRuntime({ BILLING_ENV: "live" })).toBe(true);
    expect(isLiveBillingRuntime({ BILLING_ENV: " LIVE " })).toBe(true);
    expect(isLiveBillingRuntime({ BILLING_ENV: "test" })).toBe(false);
  });

  it("treats unset or unreadable values as not live rather than throwing in a money path", () => {
    expect(isLiveBillingRuntime({})).toBe(false);
    expect(isLiveBillingRuntime({ BILLING_ENV: "   " })).toBe(false);
    expect(isLiveBillingRuntime({ BILLING_ENV: "production" })).toBe(false);
  });
});

describe("a live runtime holding a TEST page", () => {
  // Proved on live f1afc4025: the demo Claim created page TYwNqsKSZn50m39JnMtBGS36whMcu2YNe on the
  // TEST site (200 on skipwait-test.chargebee.com) and the app sent the browser to
  // billing.skipwait.me, which answered 400 "The order URL is invalid". A live process and a live
  // page are not the same thing.
  const TEST_SITE = "skipwait-test";
  const testPage = "https://skipwait-test.chargebee.com/pages/v4/TYwNqsKSZn50m39JnMtBGS36whMcu2YNe/";

  it("leaves the test site's own page where Chargebee put it", () => {
    expect(publicCheckoutUrl(testPage, "billing.skipwait.me", true, TEST_SITE)).toBe(testPage);
  });

  it("still rewrites a LIVE page, so the guard keeps doing its original job", () => {
    const livePage = "https://skipwait.chargebee.com/pages/v4/hp_live/checkout?pass_thru_content=abc";
    expect(publicCheckoutUrl(livePage, "billing.skipwait.me", true, TEST_SITE)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_live/checkout?pass_thru_content=abc",
    );
  });

  it("still rewrites a live page that came back on a host we did not predict", () => {
    expect(publicCheckoutUrl("https://skipwait-eu.chargebee.com/pages/v4/hp_1/checkout", "billing.skipwait.me", true, TEST_SITE)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
  });

  it("recognises the test site from CHARGEBEE_SITE and treats a blank value as no test site", () => {
    expect(testChargebeeSite({ CHARGEBEE_SITE: " Skipwait-Test " })).toBe("skipwait-test");
    expect(testChargebeeSite({})).toBe("");
    // With no test site configured nothing is skipped: the live rewrite is never weakened by silence.
    const livePage = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(livePage, "billing.skipwait.me", true, "")).toBe("https://billing.skipwait.me/pages/v4/hp_1/checkout");
  });
});
