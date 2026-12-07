import { describe, expect, it } from "vitest";
import { ES_TWINS, HI_TWINS, PT_BR_TWINS, hreflangFor, isHindiPath, isPtBrPath, isSpanishPath } from "../shared/hreflang";
import { PUBLIC_ROUTES } from "../shared/publicRoutes";

/**
 * The localized cluster: every page in a cluster lists every sibling and an
 * x-default, from any side. Search engines ignore one-way hreflang pairs, so
 * the table is only valid if every member emits the full set.
 */
describe("hreflang cluster", () => {
  it("every route in a twin table is a registered public route", () => {
    const registered = new Set(PUBLIC_ROUTES.map(route => route.route));
    for (const pair of [...HI_TWINS, ...ES_TWINS, ...PT_BR_TWINS]) {
      for (const path of Object.values(pair)) expect(registered.has(path), path).toBe(true);
    }
  });

  it("emits the full cluster plus x-default from every member", () => {
    for (const pair of HI_TWINS) {
      const expected = [
        { hreflang: "en", path: pair.en },
        { hreflang: "hi", path: pair.hi },
        { hreflang: "es", path: ES_TWINS.find(item => item.en === pair.en)!.es },
        { hreflang: "pt-BR", path: PT_BR_TWINS.find(item => item.en === pair.en)!.ptBr },
        { hreflang: "x-default", path: pair.en },
      ];
      for (const path of [pair.en, pair.hi, expected[2].path, expected[3].path]) {
        expect(hreflangFor(path), path).toEqual(expected);
      }
    }
  });

  it("leaves routes outside the cluster without hreflang", () => {
    expect(hreflangFor("/pricing")).toBeUndefined();
    expect(hreflangFor("/jobs")).toBeUndefined();
  });

  it("path classifiers agree with the tables and stay disjoint", () => {
    expect(isHindiPath("/hi/job-referral-kaise-maange")).toBe(true);
    expect(isSpanishPath("/es/como-pedir-un-referido")).toBe(true);
    expect(isPtBrPath("/pt-br/como-pedir-uma-indicacao")).toBe(true);
    for (const pair of HI_TWINS) {
      expect(isSpanishPath(pair.hi)).toBe(false);
      expect(isPtBrPath(pair.hi)).toBe(false);
    }
  });
});
