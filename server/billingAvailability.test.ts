import { ITEM_PRICE_LOOKUP_TIMEOUT_MS } from "./chargebeeSubscriptionApi";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planPrice, type CatalogPrice } from "../shared/billingCatalog";
import { PROBE_DEADLINE_MS, availablePriceIds, clearPriceAvailabilityCache, isPriceAvailable, itemPriceAvailability, priceAvailability } from "./billingAvailability";
import type { ProviderItemPrice } from "./chargebeeSubscriptionApi";

// The live site sells a start pass in USD; the test pretends the owner has just
// created exactly that one Chargebee item price.
const start = planPrice("start", "30d", "USD") as CatalogPrice;
const liveStart: ProviderItemPrice = { id: start.itemPriceId, status: "active", currency_code: start.currency, price: start.amount, period_unit: "month", period: 1, item_type: "plan" } as ProviderItemPrice;

const credentials = { environment: "test" as const, site: "fixture-test", apiKey: "fixture-key" };

afterEach(() => {
  clearPriceAvailabilityCache();
  vi.restoreAllMocks();
});

describe("billing availability", () => {
  it("says available only for the item price that matches the catalog exactly", async () => {
    const lookup = async (_credentials: unknown, itemPriceId: string) => (itemPriceId === start.itemPriceId ? liveStart : null);
    await expect(itemPriceAvailability(start, { credentials, lookup })).resolves.toBe("available");
    const wrongAmount: ProviderItemPrice = { ...liveStart, price: 100 } as ProviderItemPrice;
    clearPriceAvailabilityCache();
    await expect(itemPriceAvailability(start, { credentials, lookup: async () => wrongAmount })).resolves.toBe("missing");
  });

  it("reads a 30 day pass as one month and a 90 day pass as three months, never as a day count", async () => {
    const ninety = planPrice("start", "90d", "USD") as CatalogPrice;
    const live = (price: CatalogPrice, unit: string, period: number) => ({ id: price.itemPriceId, status: "active", currency_code: price.currency, price: price.amount, period_unit: unit, period, item_type: "plan" }) as ProviderItemPrice;
    const verdict = async (price: CatalogPrice, found: ProviderItemPrice) => { clearPriceAvailabilityCache(); return itemPriceAvailability(price, { credentials, lookup: async () => found }); };
    await expect(verdict(ninety, live(ninety, "month", 3))).resolves.toBe("available");
    await expect(verdict(ninety, live(ninety, "month", 1))).resolves.toBe("missing");
    await expect(verdict(start, live(start, "month", 3))).resolves.toBe("missing");
    await expect(verdict(start, live(start, "year", 1))).resolves.toBe("missing");
  });

  it("separates a missing item price from a provider that does not answer", async () => {
    clearPriceAvailabilityCache();
    await expect(itemPriceAvailability(start, { credentials, lookup: async () => null })).resolves.toBe("missing");
    clearPriceAvailabilityCache();
    await expect(itemPriceAvailability(start, { credentials, lookup: async () => { throw new Error("Chargebee 500"); } })).resolves.toBe("unknown");
    clearPriceAvailabilityCache();
    await expect(isPriceAvailable(start, { credentials, lookup: async () => { throw new Error("Chargebee 500"); } })).resolves.toBe(false);
  });

  it("bounds a lookup that never settles, and does not let it block later callers", async () => {
    const hung = vi.fn(() => new Promise<ProviderItemPrice | null>(() => {}));
    let clock = 1_000;
    const deps = { credentials, lookup: hung, probeTimeoutMs: 25, now: () => clock };

    await expect(itemPriceAvailability(start, deps)).resolves.toBe("unknown");
    expect(hung).toHaveBeenCalledTimes(1);

    // While the "unknown" answer is cached the probe is not repeated...
    await expect(itemPriceAvailability(start, deps)).resolves.toBe("unknown");
    expect(hung).toHaveBeenCalledTimes(1);

    // ...and once it expires a working lookup answers normally instead of joining
    // the promise that never settled.
    clock += 31_000;
    await expect(itemPriceAvailability(start, { ...deps, lookup: async () => liveStart })).resolves.toBe("available");
  });

  it("keeps the probe budget above the provider layer's own abort", () => {
    // server/chargebeeSubscriptionApi.ts stops one item price lookup at
    // ITEM_PRICE_LOOKUP_TIMEOUT_MS. A tighter app backstop would report a
    // working but slow provider as "unknown" and make the catalog refuse prices
    // it can actually read (a live cold resolve of the whole catalog measures
    // 7.0-7.6s).
    expect(PROBE_DEADLINE_MS).toBeGreaterThan(ITEM_PRICE_LOOKUP_TIMEOUT_MS);
  });

  it("reports unknown ids and saleable ids together for a whole catalog", async () => {
    const prices = [start, planPrice("momentum", "30d", "USD") as CatalogPrice];
    const report = await priceAvailability(prices, {
      credentials,
      lookup: async (_credentials, itemPriceId) => {
        if (itemPriceId === start.itemPriceId) return liveStart;
        throw new Error("provider unreachable");
      },
    });
    expect([...report.available]).toEqual([start.itemPriceId]);
    expect([...report.unknown]).toEqual([prices[1].itemPriceId]);
    expect(await availablePriceIds(prices, { credentials, lookup: async () => liveStart })).toEqual(new Set([start.itemPriceId]));
  });
});
