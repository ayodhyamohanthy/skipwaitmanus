import { describe, expect, it, vi } from "vitest";
import { ES_GUIDES } from "./guidesEs";
import { ES_TWINS, hreflangFor, isSpanishPath } from "../../../shared/hreflang";
import { guideFor } from "./guides";
import { PUBLIC_ROUTES, publicRoute } from "../../../shared/publicRoutes";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";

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

// MONEY-free-card-claims (D-150000, D-219 (3), D-079, D-1259): production unlocks the free allowance only after a
// verified card, so every free-allowance claim in the Spanish guides carries "con una tarjeta verificada" while the
// production mirror requires it; with the mirror off the copy reverts to today's wording.
describe("Spanish guides state the verified-card free allowance (D-150000)", () => {
  it("carries the translated condition on every free-allowance claim while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const text = JSON.stringify(ES_GUIDES);
    expect(text).toContain("Tienes 3 referidos gratis cada mes con una tarjeta verificada");
    expect(text).toContain("Cada mes tienes 3 referidos gratis con una tarjeta verificada");
    expect(text).not.toMatch(/sin tarjeta/i);
  });

  it("reverts to the old wording when the mirror is off", async () => {
    vi.resetModules();
    vi.doMock("../../../shared/planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("../../../shared/planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./guidesEs");
      const text = JSON.stringify(mod.ES_GUIDES);
      expect(text).toContain("Tienes 3 referidos gratis cada mes, y el costo se muestra antes de enviar.");
      expect(text).toContain("Cada mes tienes 3 referidos gratis, y el precio se muestra antes de enviar.");
      expect(text).not.toContain("tarjeta verificada");
    } finally {
      vi.doUnmock("../../../shared/planFamily");
      vi.resetModules();
    }
  });
});
