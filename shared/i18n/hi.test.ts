import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import english from "../../design/goal-ui/content.json";
import hindi from "./locales/hi.json";
import { LANGUAGES, isVisibleLanguage, visibleLanguages } from "../languages";
import { collectEnglishLeaves, translate, validateLocaleAgainstEnglish } from "./catalog";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const sourceFile = new URL("../../design/goal-ui/content.json", import.meta.url);
const sourceBefore = readFileSync(sourceFile, "utf8");
const englishBefore = JSON.stringify(english);
const englishLeaves = collectEnglishLeaves(english);
const hindiLeaves = collectEnglishLeaves(hindi);

// These fields carry fixture identity, renderer inputs or keyboard bindings,
// rather than prose. Display labels and descriptive fixture notes are Hindi.
const machinePath = /\.(?:id|mode|route|navActive|icon|documentsIcon|tone|glyph|slug|initials|domain|href|ref|rowId|state|status|section|style|terminal|kind|code|key|marker|plan|askId|focusedAskId|fileName|inputAttributes|counterFormat|counter|functionsSeparator|seekerInitials|referrerInitials)$|\.(?:keys|windowsKeys|matches)(?:\.\d+)?$|\.(?:icons|nodeIcons)\.[^.]+$/;
const machineDisplayValues = new Set([
  "initials", "name", "functions", "availability", "company", "role", "status", "stepper", "nextStep",
]);
const properNames = [
  "SkipWait", "skipwait.me", "Kestrel Pay", "Fernhill Bank", "Larkspur Retail",
  "Monsoon Analytics", "Orbit Freight", "Quillmint", "Tidewell Health", "LinkedIn",
  "Triage Desk", "Ledger", "Signal", "Figma", "Android", "Go", "Series B",
  "Bengaluru", "Mumbai", "Hyderabad", "Pune", "India",
];
const technicalTokens = /https?:\/\/[^\s]+|(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_.-]+|\b[a-zA-Z0-9_-]+\.(?:com|me|ts|tsx|pdf)\b|\b(?:openToReferrals|askStrength|p99|KYC|LPA|stage|results\.summary)\b|\b\d+ (?:Oct|Sep|Nov)\b|₹\d+ crore|\b(?:R|JR)-[A-Z0-9]+\b|\{[a-zA-Z_][a-zA-Z0-9_]*\}/g;
const amounts = /[₹$€£−]?\d+(?:[.,]\d+)*(?:[–/%+]\d+)*(?:%|\+)?/g;

function assertStructure(source: JsonValue, locale: JsonValue, path = ""): void {
  if (Array.isArray(source)) {
    if (!Array.isArray(locale)) throw new Error(`${path}: expected an array`);
    expect(locale.length, path).toBe(source.length);
    source.forEach((value, index) => assertStructure(value, locale[index], `${path}.${index}`));
    return;
  }
  if (source !== null && typeof source === "object") {
    if (locale === null || typeof locale !== "object" || Array.isArray(locale)) {
      throw new Error(`${path}: expected an object`);
    }
    const keys = Object.keys(source).filter(key => path !== "" || key !== "_meta");
    expect(Object.keys(locale), path).toEqual(keys);
    keys.forEach(key => assertStructure(source[key], locale[key], path ? `${path}.${key}` : key));
    return;
  }
  expect(typeof locale, path).toBe(typeof source);
  if (typeof source !== "string") expect(locale, path).toBe(source);
}

describe("I18N-hindi complete, unreviewed catalogue", () => {
  it("covers all 687 English leaves with exact keys and placeholders", () => {
    expect(validateLocaleAgainstEnglish(english, hindi)).toEqual({
      totalEnglishLeaves: 687,
      presentLeaves: 687,
      missingKeys: [],
      extraKeys: [],
      placeholderMismatches: [],
    });
    expect(hindiLeaves.size).toBe(687);
    expect(Object.hasOwn(hindi, "_meta")).toBe(false);
    assertStructure(english, hindi);
  });

  it("resolves every key through the registered Hindi tree without fallback", () => {
    for (const [path, leaf] of hindiLeaves) {
      expect(typeof leaf, path).toBe("string");
      expect(translate("hi", path), path).toEqual({ text: leaf, fellBack: false });
    }
  });

  it("preserves machine values, empty strings, amounts, technical tokens and proper names", () => {
    for (const [path, source] of englishLeaves) {
      const locale = hindiLeaves.get(path);
      if (typeof source !== "string" || typeof locale !== "string") {
        throw new Error(`${path}: expected matching string leaves`);
      }
      if (source === "" || machinePath.test(path) || machineDisplayValues.has(source)
        || /^(?:\d+ [A-Z][a-z]{2}|₹28–34 LPA)$/.test(source)) {
        expect(locale, path).toBe(source);
      }
      // Hindi word order may move an intact amount or placeholder.
      expect((locale.match(amounts) ?? []).sort(), `${path}: amounts`).toEqual((source.match(amounts) ?? []).sort());
      expect((locale.match(technicalTokens) ?? []).sort(), `${path}: technical tokens`).toEqual((source.match(technicalTokens) ?? []).sort());
      for (const name of properNames) {
        const token = new RegExp(`(?<![A-Za-z])${name.replaceAll(".", "\\.")}(?![A-Za-z])`, "g");
        expect(locale.match(token)?.length ?? 0, `${path}: ${name}`).toBe(source.match(token)?.length ?? 0);
      }
      // Free is a plan name in "Free plan", but an adjective in "Free credits".
      if (source.includes("Free plan")) {
        expect(locale.match(/\bFree\b/g)?.length ?? 0, `${path}: plan name`).toBe(source.match(/\bFree\b/g)?.length ?? 0);
      }
      if (source === locale && /[A-Za-z]/.test(source)) {
        const technicalValue = machinePath.test(path) || machineDisplayValues.has(source)
          || properNames.includes(source) || /^(?:\d+ [A-Z][a-z]{2}|₹28–34 LPA)$/.test(source)
          || /^(?:https?:\/\/|[a-z0-9-]+\.(?:com|me)(?:\/|$)|[A-Z]{1,2}-[A-Z0-9]+$)/.test(source)
          || path === "shareImpact.acceptRateValue";
        expect(technicalValue, `${path}: human copy must not be English padding`).toBe(true);
      }
      expect(locale, path).not.toMatch(/\b(?:TODO|FIXME|TRANSLATE_ME|lorem ipsum)\b/i);
    }
  });

  it("contains Hindi trust, empty, error and descriptive fixture copy", () => {
    const paths = [
      "screenA.subheading", "screenA.askDrawer.privacyNote", "screenA.askDrawer.cost.detail",
      "screenA.persona", "shell.creditsPill.fixtureMath", "screenB.detail.acceptNote",
      "screenB.detail.whyMe.bullets.0", "screenC.stepper.rules", "screenC.asks.0.nextStep",
      "otherStates.queueEmpty.title", "otherStates.asksEmpty.body",
      "otherStates.directoryError.title", "otherStates.asksError.body",
      "otherStates.balanceError.rule", "claimCompany.confirmNote", "claimCompany.error",
    ];
    for (const path of paths) {
      const result = translate("hi", path);
      expect(result.fellBack, path).toBe(false);
      expect(result.text, path).toMatch(/[\u0900-\u097f]/);
      expect(result.text, path).not.toBe(englishLeaves.get(path));
    }
    expect(translate("hi", "screenA.askDrawer.title").text).toBe("रेफ़रल का अनुरोध करें");
    expect(translate("hi", "screenA.search.value")).toEqual({ text: "", fellBack: false });
    expect(translate("hi", "otherStates.directoryError.action").text).toBe("फिर कोशिश करें");
  });

  it("interpolates unchanged placeholder names without changing caller data", () => {
    const params = { screenName: "Ana", company: "Kestrel Pay" };
    expect(translate("hi", "shareImpact.verifiedLine", params)).toEqual({
      text: "Ana · Kestrel Pay में सत्यापित", fellBack: false,
    });
    expect(params).toEqual({ screenName: "Ana", company: "Kestrel Pay" });
    expect(translate("hi", "shareImpact.referredBig", { count: 3 }).text).toBe("3 रेफ़रल");
    expect(translate("hi", "shareImpact.referredBigOne", { count: 1 }).text).toBe("1 रेफ़रल");
    expect(translate("hi", "shareImpact.referredBigZero").text).toBe("कोई रेफ़रल नहीं");
  });

  it("keeps Hindi unreviewed and absent from selectable languages", () => {
    expect(LANGUAGES.find(language => language.code === "hi")?.reviewed).toBe(false);
    expect(isVisibleLanguage("hi")).toBe(false);
    expect(visibleLanguages().map(language => language.code)).toEqual(["en", "es", "pt"]);
  });

  it("leaves the authoritative English file and all English lookups unchanged", () => {
    for (const [path, leaf] of englishLeaves) {
      expect(translate("en", path), path).toEqual({ text: leaf, fellBack: false });
    }
    expect(JSON.stringify(english)).toBe(englishBefore);
    expect(readFileSync(sourceFile, "utf8")).toBe(sourceBefore);
  });
});
