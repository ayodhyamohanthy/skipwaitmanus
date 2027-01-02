import { afterEach, describe, expect, it, vi } from "vitest";
import { createManagePaymentSourcesPage } from "./chargebeeAccountApi";

const credentials = { site: "fixture-test", apiKey: "fixture-key" };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("createManagePaymentSourcesPage (BILLING-checkout-host)", () => {
  it("opens the card page on the public billing host, not the raw Chargebee origin", async () => {
    vi.stubEnv("BILLING_ENV", "live");
    vi.stubEnv("CHARGEBEE_SITE", "skipwait-test");
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ hosted_page: { url: "https://fixture-test.chargebee.com/pages/v4/hp_card/manage_payment_sources" } }), { status: 200 });
    }));
    const url = await createManagePaymentSourcesPage(credentials, { customerId: "cust_1", redirectUrl: "https://skipwait.me/plans?card-validation=return" });
    expect(url).toBe("https://billing.skipwait.me/pages/v4/hp_card/manage_payment_sources");
    expect(seen[0]).toBe("https://fixture-test.chargebee.com/api/v2/hosted_pages/manage_payment_sources");
  });
});
