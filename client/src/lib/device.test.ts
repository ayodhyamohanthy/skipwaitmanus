import{describe,expect,it}from"vitest";import{CONTENT_LANGUAGE,getDeviceLocale,initializeDevicePreferences,resolveDeviceLocale}from"./device";
describe("device locale and content language",()=>{
 it("keeps a canonical device preference for Intl formatting",()=>{expect(resolveDeviceLocale({languages:["fr-ca","en"],language:"en-US"})).toBe("fr-CA");expect(resolveDeviceLocale({language:"pt-br"})).toBe("pt-BR")});
 it("skips empty or malformed preferences and safely falls back",()=>{expect(resolveDeviceLocale({languages:["", "not_a_locale"],language:"de-de"})).toBe("de-DE");expect(resolveDeviceLocale({languages:["%%%"],language:""})).toBe("en");expect(resolveDeviceLocale()).toBe("en")});
 it.each(["en", "es", "pt-br"])("retains the %s document language independently of the device preference", language => {
  const root = { lang: language };
  const contentLanguage = Intl.getCanonicalLocales(language)[0];
  expect(initializeDevicePreferences({ language: "fr-CA" }, root)).toEqual({ deviceLocale: "fr-CA", contentLanguage });
  expect(getDeviceLocale()).toBe("fr-CA");
  expect(root.lang).toBe(contentLanguage);
 });
 it.each(["", "not_a_locale", "%%%"])("defaults an absent or invalid document language (%s) to English, not the device language", language => {
  const root = { lang: language };
  expect(initializeDevicePreferences({ language: "pt-BR" }, root)).toEqual({ deviceLocale: "pt-BR", contentLanguage: CONTENT_LANGUAGE });
  expect(root.lang).toBe("en");
 });
});
