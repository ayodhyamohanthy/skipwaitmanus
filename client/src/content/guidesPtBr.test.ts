import { describe, expect, it, vi } from "vitest";
import { PT_BR_GUIDES } from "./guidesPtBr";
import { PT_BR_TWINS, hreflangFor, isPtBrPath } from "../../../shared/hreflang";
import { guideFor } from "./guides";
import { PUBLIC_ROUTES, publicRoute } from "../../../shared/publicRoutes";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../../../shared/planFamily";

describe("Portuguese (Brazil) guides", () => {
  it("each pt-BR guide has a registered route, an English twin and a pair in the hreflang table", () => {
    for (const guide of PT_BR_GUIDES) {
      const route = publicRoute(guide.route);
      expect(route?.lang, guide.route).toBe("pt-BR");
      expect(guideFor(guide.twin), guide.twin).toBeDefined();
      expect(PT_BR_TWINS.some(pair => pair.ptBr === guide.route && pair.en === guide.twin)).toBe(true);
      expect(guide.sections.length).toBeGreaterThanOrEqual(4);
      expect(route!.description.length).toBeLessThanOrEqual(160);
    }
    // PT_BR_TWINS also carries the home pair { "/", "/pt-br" } (I18N-es-pt-landing wave C).
    expect(PT_BR_GUIDES).toHaveLength(PT_BR_TWINS.filter(pair => pair.ptBr !== "/pt-br").length);
  });

  it("lists self, twin and x-default for both sides of a pair, and only pt-BR routes carry lang pt-BR", () => {
    for (const pair of PT_BR_TWINS) {
      for (const path of [pair.en, pair.ptBr]) {
        const entries = hreflangFor(path)!;
        expect(entries).toContainEqual({ hreflang: "en", path: pair.en });
        expect(entries).toContainEqual({ hreflang: "pt-BR", path: pair.ptBr });
        expect(entries[entries.length - 1]).toEqual({ hreflang: "x-default", path: pair.en });
      }
    }
    for (const route of PUBLIC_ROUTES) expect(route.lang === "pt-BR").toBe(isPtBrPath(route.route));
  });

  it("makes no unverified claim: no rupee amounts, no checkout provider, no rivals", () => {
    const text = JSON.stringify(PT_BR_GUIDES);
    expect(text).not.toMatch(/₹|Rs\.?\s?\d|Razorpay|LinkedIn Premium|Naukri|Indeed/i);
  });
});

// MONEY-free-card-claims (D-150000, D-219 (3), D-079, D-1259): production unlocks the free allowance only after a
// verified card, so every free-allowance claim in the Portuguese guides carries "com um cartão verificado" while the
// production mirror requires it; with the mirror off the copy reverts to today's wording.
describe("Portuguese (Brazil) guides state the verified-card free allowance (D-150000)", () => {
  it("carries the translated condition on every free-allowance claim while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const text = JSON.stringify(PT_BR_GUIDES);
    expect(text).toContain("Você tem 3 indicações grátis por mês com um cartão verificado");
    expect(text).toContain("Todos os meses você tem 3 indicações grátis com um cartão verificado");
    expect(text).not.toMatch(/sem cartão/i);
  });

  it("reverts to the old wording when the mirror is off", async () => {
    vi.resetModules();
    vi.doMock("../../../shared/planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("../../../shared/planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./guidesPtBr");
      const text = JSON.stringify(mod.PT_BR_GUIDES);
      expect(text).toContain("Você tem 3 indicações grátis por mês, e o custo aparece antes do envio.");
      expect(text).toContain("Todos os meses você tem 3 indicações grátis, e o preço aparece antes do envio.");
      expect(text).not.toContain("cartão verificado");
    } finally {
      vi.doUnmock("../../../shared/planFamily");
      vi.resetModules();
    }
  });
});
