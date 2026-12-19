import { describe, expect, it } from "vitest";
import { LANDING_EN, type LandingContent } from "./landingContent";
import { LANDING_PT_BR, LANDING_PT_BR_MONEY_FLAGS } from "./landingContentPtBr";

// I18N-es-pt-landing (wave C): the Portuguese (Brazil) twin mirrors the English surface.
describe("LANDING_PT_BR (I18N-es-pt-landing wave C)", () => {
  it("mirrors the English structure field for field", () => {
    expect(Object.keys(LANDING_PT_BR).sort()).toEqual(Object.keys(LANDING_EN).sort());
    expect(LANDING_PT_BR.h1).toBe(`${LANDING_PT_BR.h1Lines[0]} ${LANDING_PT_BR.h1Lines[1]}.`);
    expect(LANDING_PT_BR.heroLead).toBe(LANDING_PT_BR.heroLeadParts.join(" "));
    expect(LANDING_PT_BR.quote).toBe(`${LANDING_PT_BR.quoteLead} ${LANDING_PT_BR.quoteRest}`);
    expect(LANDING_PT_BR.trustH2).toBe(LANDING_PT_BR.trustH2Parts.join(" "));
    expect(LANDING_PT_BR.goalH1).toBe(`${LANDING_PT_BR.global.h1Lines[0]} ${LANDING_PT_BR.global.h1Lines[1]} ${LANDING_PT_BR.global.h1Sr}`);
  });

  it("keeps counts, routes and sourced figures identical to English", () => {
    expect(LANDING_PT_BR.seekerSteps).toHaveLength(LANDING_EN.seekerSteps.length);
    expect(LANDING_PT_BR.employeeSteps).toHaveLength(LANDING_EN.employeeSteps.length);
    expect(LANDING_PT_BR.commitments).toHaveLength(LANDING_EN.commitments.length);
    expect(LANDING_PT_BR.explore.map(link => link.href)).toEqual(LANDING_EN.explore.map(link => link.href));
    expect(LANDING_PT_BR.employerLink.href).toBe(LANDING_EN.employerLink.href);
    // The two English guides with Portuguese (Brazil) twins resolve to the /es routes; the
    // two Hindi entries are dropped (hreflang owns discovery), the rest match.
    expect(LANDING_PT_BR.guides.map(link => link.href)).toEqual([
      "/for-employees",
      "/how-to-apply-for-jobs",
      "/job-applying-platforms",
      "/skipwait-vs-job-boards",
      "/what-is-skipwait",
      "/job-referral-platforms",
      "/pt-br/como-escolher-plataforma-de-indicacoes",
      "/how-employees-refer-candidates",
      "/referral-request-message-template",
      "/pt-br/como-pedir-uma-indicacao",
      "/how-to-get-a-referral-without-knowing-anyone",
      "/linkedin-referral-message-examples",
      "/referral-vs-cold-application",
      "/job-referral-platform-india",
    ]);
    expect(LANDING_PT_BR.faq).toHaveLength(LANDING_EN.faq.length);
    expect(LANDING_PT_BR.compareRows).toHaveLength(LANDING_EN.compareRows.length);
    expect(LANDING_PT_BR.figuresHref).toBe(LANDING_EN.figuresHref);
    expect(LANDING_PT_BR.compareRows[2][1]).toContain("39-55");
    expect(LANDING_PT_BR.compareRows[2][2]).toContain("29");
    expect(LANDING_PT_BR.compareRows[3][2]).toContain("7%");
    expect(LANDING_PT_BR.compareRows[3][2]).toContain("40%");
    expect(LANDING_PT_BR.footerCols.map(col => col.links.map(([href]) => href))).toEqual(
      LANDING_EN.footerCols.map(col => col.links.map(([href]) => href)),
    );
    expect(LANDING_PT_BR.global.wordmarks).toEqual(LANDING_EN.global.wordmarks);
    expect(LANDING_PT_BR.global.createAccountLink).toBe("Primeira vez aqui? Crie uma conta grátis.");
    expect(LANDING_PT_BR.steps(LANDING_PT_BR.costCopy)).toHaveLength(3);
    expect(LANDING_PT_BR.trust(LANDING_PT_BR.costCopy)).toHaveLength(3);
    expect(LANDING_PT_BR.fairRules(LANDING_PT_BR.costCopy)).toHaveLength(6);
    expect(LANDING_PT_BR.steps(LANDING_PT_BR.costCopy)[1].body).toBe(LANDING_PT_BR.costCopy.stepBody);
    expect(LANDING_PT_BR.trust(LANDING_PT_BR.costCopy)[2].body).toBe(LANDING_PT_BR.costCopy.waitBody);
    expect(LANDING_PT_BR.fairRules(LANDING_PT_BR.costCopy)[3]).toBe(LANDING_PT_BR.costCopy.fairRule);
  });

  it("keeps the brand and the meta envelope", () => {
    const all = JSON.stringify(LANDING_PT_BR);
    expect(all).toContain("skipwait.me");
    expect(LANDING_PT_BR.title.length).toBeLessThanOrEqual(60);
    expect(LANDING_PT_BR.summary.length).toBeLessThanOrEqual(160);
  });

  it("translates the full credit rule in the FAQ (D-063) for the enabled money variants", () => {
    // Guard: the FAQ wording mirrors the ENABLED moneyCopy variants. When a
    // flag flips, this test fails and the Spanish copy updates in the same
    // change, mirroring the English D-042 rule.
    expect(LANDING_PT_BR_MONEY_FLAGS).toEqual({ askNoExpiry: true, referredDeadline: true });
    const cost = LANDING_PT_BR.faq.find(item => item.question === "Quanto custa?")?.answer ?? "";
    expect(cost).toContain("não expira");
    expect(cost).toContain("30 dias");
    expect(cost).toContain("1 é descontado do seu saldo");
    expect(cost).toContain("a cobrança se mantém");
    expect(cost).toContain("reabre para outros funcionários");
  });

  it("contains no untranslated English sentences", () => {
    const english = new Set([
      LANDING_EN.title, LANDING_EN.summary, LANDING_EN.h1, LANDING_EN.heroLead,
      ...LANDING_EN.faq.flatMap(item => [item.question, item.answer]),
      LANDING_EN.bandLead, LANDING_EN.footerBlurb,
    ]);
    for (const value of [LANDING_PT_BR.title, LANDING_PT_BR.summary, LANDING_PT_BR.h1, LANDING_PT_BR.heroLead, LANDING_PT_BR.bandLead, LANDING_PT_BR.footerBlurb, ...LANDING_PT_BR.faq.flatMap(item => [item.question, item.answer])]) {
      expect(english.has(value)).toBe(false);
    }
  });
});
