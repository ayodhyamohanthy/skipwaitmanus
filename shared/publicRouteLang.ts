/**
 * I18N-lang-writer (owner, 27 Dec 2026): the client's document-language writer needs only which localized
 * routes declare which language. Reading it from `publicRoute()` in shared/publicRoutes.ts pulled the whole
 * public route registry (~25 KB raw) into the entry chunk on every route; this small table is the same
 * answer for exactly those routes. shared/publicRouteLang.test.ts pins it to PUBLIC_ROUTES so the two
 * cannot drift.
 */
export type PublicRouteLang = "hi" | "es" | "pt-BR";

const PUBLIC_ROUTE_LANGS: Readonly<Record<string, PublicRouteLang>> = Object.freeze({
  "/es": "es",
  "/pt-br": "pt-BR",
  "/hi/job-referral-kaise-maange": "hi",
  "/hi/job-referral-platform": "hi",
  "/es/como-pedir-un-referido": "es",
  "/es/elegir-plataforma-de-referidos": "es",
  "/pt-br/como-pedir-uma-indicacao": "pt-BR",
  "/pt-br/como-escolher-plataforma-de-indicacoes": "pt-BR",
});

/** The language PUBLIC_ROUTES declares for a localized path, else undefined. */
export function publicRouteLang(path: string): PublicRouteLang | undefined {
  return PUBLIC_ROUTE_LANGS[path];
}
