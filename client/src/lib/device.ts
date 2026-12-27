export type DeviceLocaleSource={languages?:readonly string[];language?:string};
export const CONTENT_LANGUAGE="en";
let deviceLocale=CONTENT_LANGUAGE;
function canonicalLocale(value:unknown){if(typeof value!=="string")return;const candidate=value.trim();if(!candidate)return;try{return Intl.getCanonicalLocales(candidate)[0]}catch{return}}
/** Device preference for Intl date/number formatting. It does not describe UI copy. */
export function resolveDeviceLocale(source?:DeviceLocaleSource):string{
 for(const value of source?.languages??[]){const locale=canonicalLocale(value);if(locale)return locale}
 return canonicalLocale(source?.language)||CONTENT_LANGUAGE;
}
/**
 * I18N-lang-writer (owner, 27 Dec 2026): this used to set the document's lang to CONTENT_LANGUAGE as well, on the
 * theory that the UI copy was English. It is not, and this runs at boot from main.tsx before React mounts, so on
 * /es, /pt-br and the Hindi guides it reset a correct document to "en" and a screen reader announced a Spanish
 * page as English. A device preference for Intl date and number formatting says nothing about the document's
 * language: the route declares that, the server sends it, and a writer with no answer about it writes nothing.
 */
export function initializeDevicePreferences(source:DeviceLocaleSource|undefined){deviceLocale=resolveDeviceLocale(source);return{deviceLocale,contentLanguage:CONTENT_LANGUAGE}}
export const getDeviceLocale=()=>deviceLocale;
