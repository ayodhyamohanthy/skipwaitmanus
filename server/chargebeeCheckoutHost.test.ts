import { describe, expect, it } from "vitest";
import { chargebeePublicHost, publicCheckoutUrl } from "./chargebeeCheckoutHost";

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
