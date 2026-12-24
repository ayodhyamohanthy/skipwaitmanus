import { describe, expect, it } from "vitest";
import { ES_GUIDES } from "./guidesEs";
import { ES_TWINS, hreflangFor, isSpanishPath } from "../../../shared/hreflang";
import { guideFor } from "./guides";
import { PUBLIC_ROUTES, publicRoute } from "../../../shared/publicRoutes";

describe("Spanish guides", () => {
  it("each Spanish guide has a registered route, an English twin and a pair in the hreflang table", () => {
    for (const guide of ES_GUIDES) {
      const route = publicRoute(guide.route);
      expect(route?.lang, guide.route).toBe("es");
      expect(guideFor(guide.twin), guide.twin).toBeDefined();
      expect(ES_TWINS.some(pair => pair.es === guide.route && pair.en === guide.twin)).toBe(true);
      expect(guide.sections.length).toBeGreaterThanOrEqual(4);
      expect(route!.description.length).toBeLessThanOrEqual(160);
    }
    // ES_TWINS also carries the home pair { "/", "/es" } (I18N-es-pt-landing wave B).
    expect(ES_GUIDES).toHaveLength(ES_TWINS.filter(pair => pair.es !== "/es").length);
  });

  it("lists self, twin and x-default for both sides of a pair, and only Spanish routes carry lang es", () => {
    for (const pair of ES_TWINS) {
      for (const path of [pair.en, pair.es]) {
        const entries = hreflangFor(path)!;
        expect(entries).toContainEqual({ hreflang: "en", path: pair.en });
        expect(entries).toContainEqual({ hreflang: "es", path: pair.es });
        expect(entries[entries.length - 1]).toEqual({ hreflang: "x-default", path: pair.en });
      }
    }
    for (const route of PUBLIC_ROUTES) expect(route.lang === "es").toBe(isSpanishPath(route.route));
  });

  it("makes no unverified claim: no rupee amounts, no checkout provider, no rivals", () => {
    const text = JSON.stringify(ES_GUIDES);
    expect(text).not.toMatch(/₹|Rs\.?\s?\d|Razorpay|LinkedIn Premium|Naukri|Indeed/i);
  });
});
