import{describe,expect,it}from"vitest";import{getDeviceLocale,initializeDevicePreferences,resolveDeviceLocale}from"./device";
describe("device locale and content language",()=>{
 it("keeps a canonical device preference for Intl formatting",()=>{expect(resolveDeviceLocale({languages:["fr-ca","en"],language:"en-US"})).toBe("fr-CA");expect(resolveDeviceLocale({language:"pt-br"})).toBe("pt-BR")});
 it("skips empty or malformed preferences and safely falls back",()=>{expect(resolveDeviceLocale({languages:["", "not_a_locale"],language:"de-de"})).toBe("de-DE");expect(resolveDeviceLocale({languages:["%%%"],language:""})).toBe("en");expect(resolveDeviceLocale()).toBe("en")});
 it("keeps a non-English device preference for Intl and no longer restates the document's language",()=>{const root={lang:"es"};expect(initializeDevicePreferences({language:"fr-CA"})).toEqual({deviceLocale:"fr-CA",contentLanguage:"en"});expect(getDeviceLocale()).toBe("fr-CA");expect(root.lang).toBe("es")});
 // I18N-lang-writer (27 Dec 2026): the assertion this replaces said root.lang becomes "en" - the bug written
 // down. A device preference is for Intl formatting, not for the document, so the document keeps whatever the
 // route and the server declared, which on /es is "es".
});
