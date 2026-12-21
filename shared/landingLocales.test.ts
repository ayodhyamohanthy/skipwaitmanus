import { describe, expect, it } from "vitest";
import { LANDING_EN } from "./landingContent";
import { LANDING_ES } from "./landingContentEs";
import { LANDING_PT_BR } from "./landingContentPtBr";
import { landingContentFor, landingLocaleForPath } from "./landingLocales";

describe("landingLocales (I18N-es-pt-landing)", () => {
  it("resolves each registered twin and falls back to English", () => {
    expect(landingContentFor("en")).toBe(LANDING_EN);
    expect(landingContentFor("es")).toBe(LANDING_ES);
    expect(landingContentFor("pt-BR")).toBe(LANDING_PT_BR);
  });

  it("maps only the locale routes to a locale", () => {
    expect(landingLocaleForPath("/")).toBe("en");
    expect(landingLocaleForPath("/es")).toBe("es");
    expect(landingLocaleForPath("/es/como-pedir-un-referido")).toBe("es");
    expect(landingLocaleForPath("/pt-br")).toBe("pt-BR");
    expect(landingLocaleForPath("/pt-br/como-pedir-uma-indicacao")).toBe("pt-BR");
    expect(landingLocaleForPath("/explore")).toBe("en");
    expect(landingLocaleForPath("/essential")).toBe("en");
  });
});
