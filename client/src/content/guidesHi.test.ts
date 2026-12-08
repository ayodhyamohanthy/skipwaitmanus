import { describe, expect, it } from "vitest";
import { HI_GUIDES } from "./guidesHi";
import { HI_TWINS, hreflangFor, isHindiPath } from "../../../shared/hreflang";
import { guideFor } from "./guides";
import { PUBLIC_ROUTES, publicRoute } from "../../../shared/publicRoutes";

describe("Hindi guides", () => {
  it("each Hindi guide has a registered route, an English twin and a pair in the hreflang table", () => {
    for (const guide of HI_GUIDES) {
      const route = publicRoute(guide.route);
      expect(route?.lang, guide.route).toBe("hi");
      expect(guideFor(guide.twin), guide.twin).toBeDefined();
      expect(HI_TWINS.some(pair => pair.hi === guide.route && pair.en === guide.twin)).toBe(true);
      expect(guide.sections.length).toBeGreaterThanOrEqual(4);
      expect(route!.description.length).toBeLessThanOrEqual(160);
    }
    expect(HI_GUIDES).toHaveLength(HI_TWINS.length);
  });

  it("lists self, twin and x-default for both sides of a pair, and only Hindi routes carry lang", () => {
    for (const pair of HI_TWINS) {
      for (const path of [pair.en, pair.hi]) {
        const entries = hreflangFor(path)!;
        expect(entries).toContainEqual({ hreflang: "en", path: pair.en });
        expect(entries).toContainEqual({ hreflang: "hi", path: pair.hi });
        expect(entries[entries.length - 1]).toEqual({ hreflang: "x-default", path: pair.en });
      }
    }
    for (const route of PUBLIC_ROUTES) expect(route.lang === "hi").toBe(isHindiPath(route.route));
  });

  it("makes no unverified claim: no rupee amounts, no checkout provider, no rivals", () => {
    const text = JSON.stringify(HI_GUIDES);
    expect(text).not.toMatch(/₹|रुपये|रुपए|रुपया|Rs\.?\s?\d|Razorpay|LinkedIn Premium|Naukri|Indeed/i);
  });
});
