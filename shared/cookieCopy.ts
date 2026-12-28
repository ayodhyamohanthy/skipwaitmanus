// Cookie banner copy (the owner's privacy wording), split from shared/landingContent.ts so the banner
// does not pull the whole landing copy deck into every route graph (PERF-phone-budget-2500-next).
// landingContent.ts spreads the English strings into GLOBAL_LANDING unchanged; the locale landings
// spread their own twin. The English bytes are pinned by landingMobileChoice.test.tsx.
export type CookieCopy = {
  cookieStrong: string;
  cookieBody: string;
  cookieAcceptAll: string;
  cookieEssential: string;
  cookieEssentialOnly: string;
  cookieDismiss: string;
  cookiePrivacy: string;
};

export const COOKIE_COPY_EN: CookieCopy = {
  cookieStrong: "Cookies, honestly.",
  cookieBody: "Essential ones keep you signed in. Optional analytics help us improve - never sold, never ads.",
  cookieAcceptAll: "Accept all",
  cookieEssential: "Essential only",
  cookieEssentialOnly: "Essential cookies only: they keep you signed in and the site working.",
  cookieDismiss: "Got it",
  cookiePrivacy: "Privacy",
};

export const COOKIE_COPY_ES: CookieCopy = {
  cookieStrong: "Cookies, sin rodeos.",
  cookieBody: "Las esenciales mantienen tu sesión iniciada. Las analíticas opcionales nos ayudan a mejorar: nunca se venden, nunca anuncios.",
  cookieAcceptAll: "Aceptar todas",
  cookieEssential: "Solo esenciales",
  cookieEssentialOnly: "Solo cookies esenciales: mantienen tu sesión iniciada y el sitio funcionando.",
  cookieDismiss: "Entendido",
  cookiePrivacy: "Privacidad",
};

export const COOKIE_COPY_PT_BR: CookieCopy = {
  cookieStrong: "Cookies, sem rodeios.",
  cookieBody: "Os essenciais mantêm você conectado. As analíticas opcionais nos ajudam a melhorar: nunca são vendidas, nunca anúncios.",
  cookieAcceptAll: "Aceitar todas",
  cookieEssential: "Só essenciais",
  cookieEssentialOnly: "Apenas cookies essenciais: mantêm você conectado e o site funcionando.",
  cookieDismiss: "Entendi",
  cookiePrivacy: "Privacidade",
};

export type CookieLocale = "en" | "es" | "pt-BR";

export const COOKIE_COPY: Record<CookieLocale, CookieCopy> = {
  en: COOKIE_COPY_EN,
  es: COOKIE_COPY_ES,
  "pt-BR": COOKIE_COPY_PT_BR,
};
