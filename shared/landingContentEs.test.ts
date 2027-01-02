import { describe, expect, it, vi } from "vitest";
import { LANDING_EN, type LandingContent } from "./landingContent";
import { LANDING_ES, LANDING_ES_MONEY_FLAGS } from "./landingContentEs";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "./planFamily";

// I18N-es-pt-landing (wave B): the Spanish twin mirrors the English surface.
describe("LANDING_ES (I18N-es-pt-landing wave B)", () => {
  it("mirrors the English structure field for field", () => {
    expect(Object.keys(LANDING_ES).sort()).toEqual(Object.keys(LANDING_EN).sort());
    expect(LANDING_ES.h1).toBe(`${LANDING_ES.h1Lines[0]} ${LANDING_ES.h1Lines[1]}.`);
    expect(LANDING_ES.heroLead).toBe(LANDING_ES.heroLeadParts.join(" "));
    expect(LANDING_ES.quote).toBe(`${LANDING_ES.quoteLead} ${LANDING_ES.quoteRest}`);
    expect(LANDING_ES.trustH2).toBe(LANDING_ES.trustH2Parts.join(" "));
    expect(LANDING_ES.goalH1).toBe(`${LANDING_ES.global.h1Lines[0]} ${LANDING_ES.global.h1Lines[1]} ${LANDING_ES.global.h1Sr}`);
  });

  it("keeps counts, routes and sourced figures identical to English", () => {
    expect(LANDING_ES.seekerSteps).toHaveLength(LANDING_EN.seekerSteps.length);
    expect(LANDING_ES.employeeSteps).toHaveLength(LANDING_EN.employeeSteps.length);
    expect(LANDING_ES.commitments).toHaveLength(LANDING_EN.commitments.length);
    expect(LANDING_ES.explore.map(link => link.href)).toEqual(LANDING_EN.explore.map(link => link.href));
    expect(LANDING_ES.employerLink.href).toBe(LANDING_EN.employerLink.href);
    // The two English guides with Spanish twins resolve to the /es routes; the
    // two Hindi entries are dropped (hreflang owns discovery), the rest match.
    expect(LANDING_ES.guides.map(link => link.href)).toEqual([
      "/for-employees",
      "/how-to-apply-for-jobs",
      "/job-applying-platforms",
      "/skipwait-vs-job-boards",
      "/what-is-skipwait",
      "/job-referral-platforms",
      "/es/elegir-plataforma-de-referidos",
      "/how-employees-refer-candidates",
      "/referral-request-message-template",
      "/es/como-pedir-un-referido",
      "/how-to-get-a-referral-without-knowing-anyone",
      "/linkedin-referral-message-examples",
      "/referral-vs-cold-application",
      "/job-referral-platform-india",
    ]);
    expect(LANDING_ES.faq).toHaveLength(LANDING_EN.faq.length);
    expect(LANDING_ES.compareRows).toHaveLength(LANDING_EN.compareRows.length);
    expect(LANDING_ES.figuresHref).toBe(LANDING_EN.figuresHref);
    expect(LANDING_ES.compareRows[2][1]).toContain("39-55");
    expect(LANDING_ES.compareRows[2][2]).toContain("29");
    expect(LANDING_ES.compareRows[3][2]).toContain("7%");
    expect(LANDING_ES.compareRows[3][2]).toContain("40%");
    expect(LANDING_ES.footerCols.map(col => col.links.map(([href]) => href))).toEqual(
      LANDING_EN.footerCols.map(col => col.links.map(([href]) => href)),
    );
    expect(LANDING_ES.global.wordmarks).toEqual(LANDING_EN.global.wordmarks);
    expect(LANDING_ES.global.createAccountLink).toBe("¿Primera vez aquí? Crea una cuenta gratis.");
    expect(LANDING_ES.global.barLead).toContain("empleado verificado");
    expect(LANDING_ES.global.createAccountNote).toContain("Inicias sesión para enviar");
    expect(LANDING_ES.steps(LANDING_ES.costCopy)).toHaveLength(3);
    expect(LANDING_ES.trust(LANDING_ES.costCopy)).toHaveLength(3);
    expect(LANDING_ES.fairRules(LANDING_ES.costCopy)).toHaveLength(6);
    expect(LANDING_ES.steps(LANDING_ES.costCopy)[1].body).toBe(LANDING_ES.costCopy.stepBody);
    expect(LANDING_ES.trust(LANDING_ES.costCopy)[2].body).toBe(LANDING_ES.costCopy.waitBody);
    expect(LANDING_ES.fairRules(LANDING_ES.costCopy)[3]).toBe(LANDING_ES.costCopy.fairRule);
  });

  it("keeps the brand and the meta envelope", () => {
    const all = JSON.stringify(LANDING_ES);
    expect(all).toContain("skipwait.me");
    expect(LANDING_ES.title.length).toBeLessThanOrEqual(60);
    expect(LANDING_ES.summary.length).toBeLessThanOrEqual(160);
  });

  it("translates the full credit rule in the FAQ (D-063) for the enabled money variants", () => {
    // Guard: the FAQ wording mirrors the ENABLED moneyCopy variants. When a
    // flag flips, this test fails and the Spanish copy updates in the same
    // change, mirroring the English D-042 rule.
    expect(LANDING_ES_MONEY_FLAGS).toEqual({ askNoExpiry: true, referredDeadline: true });
    const cost = LANDING_ES.faq.find(item => item.question === "¿Cuánto cuesta?")?.answer ?? "";
    expect(cost).toContain("no caduca");
    expect(cost).toContain("30 días");
    expect(cost).toContain("se descuenta 1 crédito de tu saldo");
    expect(cost).toContain("el cargo se mantiene");
    expect(cost).toContain("se reabre a otros empleados");
  });

  it("contains no untranslated English sentences", () => {
    const english = new Set([
      LANDING_EN.title, LANDING_EN.summary, LANDING_EN.h1, LANDING_EN.heroLead,
      ...LANDING_EN.faq.flatMap(item => [item.question, item.answer]),
      LANDING_EN.bandLead, LANDING_EN.footerBlurb,
    ]);
    for (const value of [LANDING_ES.title, LANDING_ES.summary, LANDING_ES.h1, LANDING_ES.heroLead, LANDING_ES.bandLead, LANDING_ES.footerBlurb, ...LANDING_ES.faq.flatMap(item => [item.question, item.answer])]) {
      expect(english.has(value)).toBe(false);
    }
  });
});

// MONEY-free-card-claims (D-150000, D-219 (3), D-079, D-1259): the "¿Cuánto cuesta?" answer mirrors the English
// ASK_COST_SENTENCE, so it carries "con una tarjeta verificada" while the production mirror requires the card; with
// the mirror off the answer reverts to today's wording.
describe("LANDING_ES states the verified-card free allowance (D-150000)", () => {
  const costAnswer = (landing: { faq: readonly { question: string; answer: string }[] }) =>
    landing.faq.find(item => item.question === "¿Cuánto cuesta?")?.answer ?? "";

  it("carries the translated condition in the cost answer while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const answer = costAnswer(LANDING_ES);
    expect(answer).toContain("3 referidos gratis cada mes con una tarjeta verificada;");
    expect(answer).not.toMatch(/sin tarjeta/i);
  });

  it("reverts to the old wording when the mirror is off", async () => {
    vi.resetModules();
    vi.doMock("./planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("./planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./landingContentEs");
      const answer = costAnswer(mod.LANDING_ES);
      expect(answer).toContain("3 referidos gratis cada mes; las solicitudes de referido extra usan tu saldo.");
      expect(answer).not.toContain("tarjeta verificada");
    } finally {
      vi.doUnmock("./planFamily");
      vi.resetModules();
    }
  });
});

// MONEY-free-card-claims-landing-locales (D-960000, D-720000, D-079, D-1259): the Spanish landing cost sentences
// are the locale twins of the English LANDING_REFERRAL_COST and carry the same verified-card condition while the
// production mirror requires the card; with the mirror off both are byte-identical to the earlier sentences.
describe("LANDING_ES landing cost copy states the verified-card condition (D-960000)", () => {
  it("carries the condition while the mirror requires it", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    expect(LANDING_ES.costCopy.stepBody).toBe("Mira el costo antes de enviar. Tu solicitud usa un referido del nivel del puesto: primero incluido en tu plan, luego tu cuota gratis mensual con una tarjeta verificada y luego uno que hayas comprado.");
    expect(LANDING_ES.costCopy.fairRule).toBe("Un referido solo se usa cuando un empleado verificado puede ver tu solicitud; nada mientras espera. Fuera de la banda de tu plan, solo se aplica tu cuota gratis, con una tarjeta verificada.");
    expect(LANDING_ES.costCopy.stepBody).not.toMatch(/sin tarjeta/i);
    expect(LANDING_ES.costCopy.fairRule).not.toMatch(/sin tarjeta/i);
  });

  it("reverts to the earlier sentences when the mirror is off", async () => {
    vi.resetModules();
    vi.doMock("./planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("./planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const mod = await import("./landingContentEs");
      expect(mod.LANDING_ES.costCopy.stepBody).toBe("Mira el costo antes de enviar. Tu solicitud usa un referido del nivel del puesto: primero incluido en tu plan, luego tu cuota gratis mensual y luego uno que hayas comprado.");
      expect(mod.LANDING_ES.costCopy.fairRule).toBe("Un referido solo se usa cuando un empleado verificado puede ver tu solicitud; nada mientras espera. Fuera de la banda de tu plan, solo se aplica tu cuota gratis.");
      expect(mod.LANDING_ES.costCopy.waitBody).toBe(LANDING_ES.costCopy.waitBody);
      expect(mod.LANDING_ES.costCopy.stepBody).not.toContain("tarjeta verificada");
      expect(mod.LANDING_ES.costCopy.fairRule).not.toContain("tarjeta verificada");
    } finally {
      vi.doUnmock("./planFamily");
      vi.resetModules();
    }
  });
});
