// RECOVERY-site-from-intent (28 Dec 2026): the hourly reconciler read every hosted page from the process runtime, so a
// TEST page id was looked up on the LIVE site, answered null, and the buyer's paid checkout sat pending. The intent row
// carries the site that issued its page; these cases pin that the page is read from the row's site, and - the part a
// "a page came back" test would miss - that the credential pair used is the one belonging to that site.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const retrieved: Array<{ runtime: { environment: string; site: string; apiKey: string }; hostedPageId: string }> = [];
vi.mock("./chargebeeSubscriptionApi", () => ({
  retrieveCheckoutSubscription: vi.fn(async (runtime: { environment: string; site: string; apiKey: string }, hostedPageId: string) => {
    retrieved.push({ runtime, hostedPageId });
    return null;
  }),
  subscriptionEventFromCheckoutPage: () => null,
}));

const { retrieveCheckoutFromIntentSite, createSubscriptionPendingReconcile } = await import("./chargebeePendingReconcile");

const saved: Record<string, string | undefined> = {};
const ENV = ["BILLING_ENV", "CHARGEBEE_SITE", "CHARGEBEE_API_KEY", "CHARGEBEE_LIVE_SITE", "CHARGEBEE_LIVE_API_KEY"] as const;

beforeEach(() => {
  for (const key of ENV) saved[key] = process.env[key];
  process.env.CHARGEBEE_SITE = "skipwait-test";
  process.env.CHARGEBEE_API_KEY = "test-key";
  process.env.CHARGEBEE_LIVE_SITE = "skipwait";
  process.env.CHARGEBEE_LIVE_API_KEY = "live-key";
  retrieved.length = 0;
});

afterEach(() => {
  for (const key of ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("the reconciler reads each page from the site that issued it", () => {
  it("a TEST row reads the TEST pair even while the process is configured live", async () => {
    process.env.BILLING_ENV = "live";
    await retrieveCheckoutFromIntentSite("hp_test", "test");
    expect(retrieved[0]).toEqual({ runtime: { environment: "test", site: "skipwait-test", apiKey: "test-key" }, hostedPageId: "hp_test" });
  });

  it("a LIVE row reads the LIVE pair even while the process is configured test", async () => {
    process.env.BILLING_ENV = "test";
    await retrieveCheckoutFromIntentSite("hp_live", "live");
    expect(retrieved[0]).toEqual({ runtime: { environment: "live", site: "skipwait", apiKey: "live-key" }, hostedPageId: "hp_live" });
  });

  it("a row written before the site column falls back to the configured environment", async () => {
    process.env.BILLING_ENV = "test";
    await retrieveCheckoutFromIntentSite("hp_old", null);
    expect(retrieved[0].runtime).toEqual({ environment: "test", site: "skipwait-test", apiKey: "test-key" });
  });

  it("a page the row's site cannot find leaves the intent pending and credits nothing", async () => {
    process.env.BILLING_ENV = "live";
    const intent = { id: 1, hostedPageId: "hp_test", checkoutIntentId: "ci_1", userId: 7, role: "job_seeker" as const, plan: "momentum", itemPriceId: "skipwait_momentum_30d-USD", currency: "USD", site: "test" as const };
    const deps = {
      listPendingIntents: vi.fn(async () => [intent]),
      retrieveCheckout: vi.fn(async (_id: string, site: "test" | "live" | null) => {
        await retrieveCheckoutFromIntentSite("hp_test", site);
        return null;
      }),
      applySubscriptionEvent: vi.fn(async () => ({ status: "applied" })),
      cancelIntent: vi.fn(async () => undefined),
      markIntentReview: vi.fn(async () => undefined),
      alert: vi.fn(async () => undefined),
    };
    const output = await createSubscriptionPendingReconcile(deps)({ nowMs: Date.parse("2026-10-21T01:00:00Z") } as never);
    expect(output).toEqual({ processed: 1, failed: 0, firstError: undefined });
    expect(deps.retrieveCheckout.mock.calls[0]).toEqual(["hp_test", "test"]);
    expect(retrieved[0].runtime.site).toBe("skipwait-test");
    expect(deps.applySubscriptionEvent).not.toHaveBeenCalled();
  });
});
