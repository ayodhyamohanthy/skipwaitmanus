import { describe, expect, it, vi } from "vitest";
import { pendingHostedPageIdsForPayment } from "./chargebeePendingHostedPages";

describe("pending hosted pages for a v2 paid event", () => {
  it("offers the plan checkout pages as well as the credit-pack pages, without duplicates", async () => {
    const paymentIntents = vi.fn(async () => [{ hostedPageId: "hp_pack" }, { hostedPageId: null }]);
    const subscriptionIntents = vi.fn(async () => [{ hostedPageId: "hp_plan" }, { hostedPageId: "hp_pack" }]);
    const ids = await pendingHostedPageIdsForPayment({ paymentIntents, subscriptionIntents });
    expect(paymentIntents).toHaveBeenCalledTimes(1);
    expect(subscriptionIntents).toHaveBeenCalledTimes(1);
    expect(ids).toEqual(["hp_pack", "hp_plan"]);
  });

  it("is empty when neither table has a pending page", async () => {
    expect(await pendingHostedPageIdsForPayment({ paymentIntents: async () => [], subscriptionIntents: async () => [] })).toEqual([]);
  });
});
