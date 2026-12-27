import { describe, expect, it } from "vitest";
import { chargebeePublicHost, publicCheckoutUrl } from "./chargebeeCheckoutHost";

const PUBLIC = "billing.skipwait.me";
const LIVE = "https://skipwait.chargebee.com/pages/v4/hp_live/checkout";

describe("publicCheckoutUrl", () => {
  it("moves a LIVE Chargebee hosted page onto the public billing host", () => {
    expect(publicCheckoutUrl(LIVE, { publicHost: PUBLIC, environment: "live" })).toBe(
      "https://billing.skipwait.me/pages/v4/hp_live/checkout",
    );
  });

  // The guard the demo fix rests on: the LIVE path must keep rewriting, or a future edit that broadens the skip
  // condition breaks real buyers silently, in production, where Razorpay declines the payment.
  it("keeps rewriting on LIVE when Chargebee answers on a host other than the live site's own", () => {
    const raw = "https://skipwait-eu.chargebee.com/pages/v4/hp_live/checkout?pass_thru_content=abc";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "live" })).toBe(
      "https://billing.skipwait.me/pages/v4/hp_live/checkout?pass_thru_content=abc",
    );
  });

  // Chargebee provisioned the custom domain on the LIVE site only (#814474), so a TEST page moved there answers
  // "The order URL is invalid". It keeps its own host, where it renders.
  it("leaves a TEST-site hosted page on the TEST site host", () => {
    const raw = "https://skipwait-test.chargebee.com/pages/v4/hp_test/checkout";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "test" })).toBe(raw);
  });

  it("leaves any Chargebee host alone on TEST, not only the TEST site's", () => {
    const raw = "https://skipwait-staging.chargebee.com/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "test" })).toBe(raw);
  });

  it("keeps the query string, which carries the pass-through content", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout?pass_thru_content=abc123&locale=es";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "live" })).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout?pass_thru_content=abc123&locale=es",
    );
  });

  it("leaves an already-public URL exactly as it was", () => {
    const raw = "https://billing.skipwait.me/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "live" })).toBe(raw);
  });

  it("never rewrites a host that is not Chargebee's", () => {
    const raw = "https://checkout.stripe.com/pay/cs_test_123";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "live" })).toBe(raw);
  });

  it("never rewrites a lookalike host that merely mentions chargebee", () => {
    const raw = "https://chargebee.com.evil.example/pages/v4/hp_1/checkout";
    expect(publicCheckoutUrl(raw, { publicHost: PUBLIC, environment: "live" })).toBe(raw);
  });

  it("leaves plain-http and unparseable values alone", () => {
    expect(publicCheckoutUrl("http://skipwait.chargebee.com/pages/v4/hp_1", { publicHost: PUBLIC, environment: "live" })).toBe(
      "http://skipwait.chargebee.com/pages/v4/hp_1",
    );
    expect(publicCheckoutUrl("not-a-url", { publicHost: PUBLIC, environment: "live" })).toBe("not-a-url");
  });

  it("drops a provider port so the custom domain's own TLS port applies", () => {
    expect(publicCheckoutUrl("https://skipwait.chargebee.com:443/pages/v4/hp_1/checkout", { publicHost: PUBLIC, environment: "live" })).toBe(
      "https://billing.skipwait.me/pages/v4/hp_1/checkout",
    );
  });

  // BILLING-checkout-host-env: the decision is the runtime's environment, so an omitted option must read the
  // process's own and an unreadable one must stay on the Razorpay-safe rewrite rather than guess TEST.
  it("reads the process's billing environment when none is given", () => {
    const raw = "https://skipwait.chargebee.com/pages/v4/hp_1/checkout";
    const before = process.env.BILLING_ENV;
    try {
      process.env.BILLING_ENV = "live";
      expect(publicCheckoutUrl(raw, { publicHost: PUBLIC })).toBe("https://billing.skipwait.me/pages/v4/hp_1/checkout");
      process.env.BILLING_ENV = "test";
      expect(publicCheckoutUrl(raw, { publicHost: PUBLIC })).toBe(raw);
      delete process.env.BILLING_ENV;
      const previousNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
      expect(publicCheckoutUrl(raw, { publicHost: PUBLIC })).toBe("https://billing.skipwait.me/pages/v4/hp_1/checkout");
      process.env.NODE_ENV = previousNodeEnv;
    } finally {
      if (before === undefined) delete process.env.BILLING_ENV; else process.env.BILLING_ENV = before;
    }
  });
});

describe("chargebeePublicHost", () => {
  it("defaults to the custom domain Chargebee accepted", () => {
    expect(chargebeePublicHost({})).toBe("billing.skipwait.me");
  });

  it("follows CHARGEBEE_PUBLIC_CHECKOUT_HOST and ignores a blank value", () => {
    expect(chargebeePublicHost({ CHARGEBEE_PUBLIC_CHECKOUT_HOST: "pay.skipwait.me" })).toBe("pay.skipwait.me");
    expect(chargebeePublicHost({ CHARGEBEE_PUBLIC_CHECKOUT_HOST: " " })).toBe("billing.skipwait.me");
  });
});
