import { describe, expect, it } from "vitest";
import { chargebeePublicHost, isLiveBillingRuntime, publicCheckoutUrl } from "./chargebeeCheckoutHost";

const LIVE = true;
const TEST = false;

describe("publicCheckoutUrl on the live runtime", () => {
  it("moves a live Chargebee hosted page onto the public billing host", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/2cRssxeXY7uSM7i8TRlre8323Rk2vn7k/cart";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", LIVE)).toBe(
      "https://billing.skipwait.me/pages/v4/2cRssxeXY7uSM7i8TRlre8323Rk2vn7k/cart",
    );
  });

  it("keeps the query string, which carries the pass-through content", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout?pass_thru_content=abc123&locale=es";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", LIVE)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout?pass_thru_content=abc123&locale=es",
    );
  });

  it("rewrites a live page even when Chargebee answers on a host we did not predict", () => {
    // The rewrite must not depend on the live site name: if Chargebee ever returns
    // a hosted page on another of its own hosts, a live checkout still has to land
    // on the domain Razorpay accepts.
    expect(publicCheckoutUrl("https://skipwait-eu.chargebee.com/pages/v4/hp_1/checkout", "billing.skipwait.me", LIVE)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
    expect(publicCheckoutUrl("https://chargebee.com/pages/v4/hp_1/checkout", "billing.skipwait.me", LIVE)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
  });

  it("leaves an already-public URL exactly as it was", () => {
    const raw = "https://billing.skipwait.me/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", LIVE)).toBe(raw);
  });

  it("never rewrites a host that is not Chargebee's", () => {
    const raw = "https://checkout.stripe.com/pay/cs_test_123";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", LIVE)).toBe(raw);
  });

  it("never rewrites a lookalike host that merely mentions chargebee", () => {
    const raw = "https://chargebee.com.evil.example/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", LIVE)).toBe(raw);
  });

  it("leaves plain-http and unparseable values alone", () => {
    expect(publicCheckoutUrl("http://skipwait.chargebee.com/pages/v4/hp_1", "billing.skipwait.me", LIVE)).toBe(
      "http://skipwait.chargebee.com/pages/v4/hp_1",
    );
    expect(publicCheckoutUrl("not-a-url", "billing.skipwait.me", LIVE)).toBe("not-a-url");
  });

  it("drops a provider port so the custom domain's own TLS port applies", () => {
    expect(publicCheckoutUrl("https://skipwait.chargebee.com:443/pages/v4/hp_1/checkout", "billing.skipwait.me", LIVE)).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
  });
});

describe("publicCheckoutUrl on the test runtime", () => {
  it("keeps the test site's own host, because the public billing host fronts live only", () => {
    // billing.skipwait.me is a CNAME to the LIVE site, so a test page id rewritten
    // onto it is a page that cannot render. This is the demo checkout's failure.
    const raw = "https://skipwait-test.chargebee.com/pages/v4/hp_test/checkout?pass_thru_content=abc123";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", TEST)).toBe(raw);
  });

  it("keeps a live-looking host too, because the decision is the runtime's, not the URL's", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, "billing.skipwait.me", TEST)).toBe(raw);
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

describe("chargebeePublicHost", () => {
  it("defaults to the custom domain Chargebee accepted", () => {
    expect(chargebeePublicHost({})).toBe("billing.skipwait.me");
  });

  it("honours an explicit override and ignores blank values", () => {
    expect(chargebeePublicHost({ CHARGEBEE_PUBLIC_CHECKOUT_HOST: "pay.example.com" })).toBe("pay.example.com");
    expect(chargebeePublicHost({ CHARGEBEE_PUBLIC_CHECKOUT_HOST: "   " })).toBe("billing.skipwait.me");
  });
});
