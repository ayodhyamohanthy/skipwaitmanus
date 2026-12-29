// PERF-landing-perf (D-1233, #5053): the landing loads every language's content on a first visit but never prints
// the cost answer (each homeFaq leaves it out). Building its two catalog prices at import cost the landing about
// 0.1 s of main thread on a throttled phone (six currency formatters), so the answer is built on first read.
import { afterEach, describe, expect, it, vi } from "vitest";

const RealNumberFormat = Intl.NumberFormat;

/** Counts every Intl.NumberFormat construction or call while `run` is in progress. */
async function countFormatters(run: () => Promise<void>): Promise<number> {
  let made = 0;
  const counting = new Proxy(RealNumberFormat, {
    construct(target, args) { made += 1; return Reflect.construct(target, args) as object; },
    apply(target, self, args) { made += 1; return Reflect.apply(target, self, args) as unknown; },
  });
  Object.defineProperty(Intl, "NumberFormat", { configurable: true, writable: true, value: counting });
  try { await run(); } finally { Object.defineProperty(Intl, "NumberFormat", { configurable: true, writable: true, value: RealNumberFormat }); }
  return made;
}

describe("the landing's cost answers (PERF-landing-perf)", () => {
  afterEach(() => { vi.resetModules(); });

  it("builds no currency formatter while the landing content of every language loads", async () => {
    vi.resetModules();
    const made = await countFormatters(async () => {
      const { landingContentFor } = await import("./landingLocales");
      for (const locale of ["en", "es", "pt-BR"] as const) expect(landingContentFor(locale).homeFaq.length).toBeGreaterThan(0);
    });
    expect(made).toBe(0);
  });

  it("still quotes the catalog's first pack, built once, in every language", async () => {
    vi.resetModules();
    const { firstPackClaim } = await import("./planCatalog");
    const { LANDING_FAQ } = await import("./landingContent");
    const { LANDING_ES } = await import("./landingContentEs");
    const { LANDING_PT_BR } = await import("./landingContentPtBr");
    const inr = firstPackClaim("INR");
    const usd = firstPackClaim("USD");
    const answer = (faq: readonly { question: string; answer: string }[], question: string) => faq.find(item => item.question === question)?.answer ?? "";
    expect(answer(LANDING_FAQ, "What does it cost?")).toContain(`(from ${inr ?? "our smallest pack"} in India, ${usd ?? "our smallest pack"} elsewhere)`);
    expect(answer(LANDING_ES.faq, "¿Cuánto cuesta?")).toContain(`(desde ${inr ?? "nuestro paquete más pequeño"} en India, ${usd ?? "nuestro paquete más pequeño"} en otros países)`);
    expect(answer(LANDING_PT_BR.faq, "Quanto custa?")).toContain(inr ?? "nosso menor pacote");
    expect(answer(LANDING_PT_BR.faq, "Quanto custa?")).toContain(usd ?? "nosso menor pacote");
    // Read again: the same text, and no formatter built a second time.
    const again = await countFormatters(async () => {
      expect(answer(LANDING_FAQ, "What does it cost?")).toBe(answer(LANDING_FAQ, "What does it cost?"));
      expect(answer(LANDING_ES.faq, "¿Cuánto cuesta?")).toContain("desde");
    });
    expect(again).toBe(0);
  });
});
