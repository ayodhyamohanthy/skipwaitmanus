import { describe, expect, it } from "vitest";
import { COMPANY_SEO_WARM_CONCURRENCY, COMPANY_SEO_WARM_PRIORITY, companySeoWarmPrioritySlugs, orderCompanySeoWarmSlugs } from "./companySeoWarmOrder";

describe("company SEO warm order", () => {
  it("puts the page with the most inventory first and breaks ties by slug", () => {
    const order = orderCompanySeoWarmSlugs([
      { slug: "zebra", jobs: 0 },
      { slug: "acme", jobs: 12 },
      { slug: "beta", jobs: 12 },
      { slug: "stripe", jobs: 707 },
    ]);
    expect(order).toEqual(["stripe", "acme", "beta", "zebra"]);
  });

  it("does not mutate the caller's list", () => {
    const candidates = [{ slug: "b", jobs: 1 }, { slug: "a", jobs: 2 }];
    orderCompanySeoWarmSlugs(candidates);
    expect(candidates.map(candidate => candidate.slug)).toEqual(["b", "a"]);
  });

  it("takes the head of that order for the priority warm, and nothing when the list is short", () => {
    const candidates = Array.from({ length: 30 }, (_, index) => ({ slug: `c-${String(index).padStart(2, "0")}`, jobs: index }));
    const priority = companySeoWarmPrioritySlugs(candidates);
    expect(priority).toHaveLength(COMPANY_SEO_WARM_PRIORITY);
    expect(priority[0]).toBe("c-29");
    expect(companySeoWarmPrioritySlugs([{ slug: "solo", jobs: 3 }])).toEqual(["solo"]);
    expect(companySeoWarmPrioritySlugs([{ slug: "solo", jobs: 3 }], 0)).toEqual([]);
  });

  it("keeps the head small and the concurrency bounded", () => {
    expect(COMPANY_SEO_WARM_PRIORITY).toBe(20);
    expect(COMPANY_SEO_WARM_CONCURRENCY).toBe(5);
    expect(COMPANY_SEO_WARM_CONCURRENCY).toBeLessThanOrEqual(COMPANY_SEO_WARM_PRIORITY);
  });
});
