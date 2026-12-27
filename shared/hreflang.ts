/**
 * English pages and their localized twins. One table drives the <html lang>,
 * the hreflang links in the prerendered head and the client head, and the
 * visible twin links on each page, so a variant cannot be declared on one side
 * only (search engines ignore one-way pairs).
 * No IP redirect: every visitor gets the URL they asked for.
 */
import { LANGUAGES } from "./languages";

export const HI_TWINS: readonly { readonly en: string; readonly hi: string }[] = [
  { en: "/how-to-ask-for-a-referral", hi: "/hi/job-referral-kaise-maange" },
  { en: "/choosing-a-job-referral-platform", hi: "/hi/job-referral-platform" },
];

export const ES_TWINS: readonly { readonly en: string; readonly es: string }[] = [
  // I18N-es-pt-landing (wave B): the home cluster. The pt-BR home twin lands in wave C.
  { en: "/", es: "/es" },
  { en: "/how-to-ask-for-a-referral", es: "/es/como-pedir-un-referido" },
  { en: "/choosing-a-job-referral-platform", es: "/es/elegir-plataforma-de-referidos" },
];

export const PT_BR_TWINS: readonly { readonly en: string; readonly ptBr: string }[] = [
  // I18N-es-pt-landing (wave C): the home cluster.
  { en: "/", ptBr: "/pt-br" },
  { en: "/how-to-ask-for-a-referral", ptBr: "/pt-br/como-pedir-uma-indicacao" },
  { en: "/choosing-a-job-referral-platform", ptBr: "/pt-br/como-escolher-plataforma-de-indicacoes" },
];

export type Hreflang = { readonly hreflang: "en" | "hi" | "es" | "pt-BR" | "x-default"; readonly path: string };

/** A language a reader can switch to from the current route (I18N-language-control, D-1300). */
export type LanguageLink = {
  readonly hreflang: "en" | "hi" | "es" | "pt-BR";
  readonly endonym: string;
  readonly path: string;
};

const LANGUAGE_CODE: Record<LanguageLink["hreflang"], string> = { en: "en", hi: "hi", es: "es", "pt-BR": "pt" };

/** The endonym from the one language registry (D-093), never a hard-coded second copy. */
function endonymFor(hreflang: LanguageLink["hreflang"]): string {
  return LANGUAGES.find(entry => entry.code === LANGUAGE_CODE[hreflang])?.endonym ?? hreflang;
}

/** The landings of the live languages, derived from the home entries of the same twin tables (D-1300). */
function liveLandings(): readonly { readonly hreflang: LanguageLink["hreflang"]; readonly path: string }[] {
  const landings: { hreflang: LanguageLink["hreflang"]; path: string }[] = [{ hreflang: "en", path: "/" }];
  const es = ES_TWINS.find(pair => pair.en === "/")?.es;
  if (es) landings.push({ hreflang: "es", path: es });
  const ptBr = PT_BR_TWINS.find(pair => pair.en === "/")?.ptBr;
  if (ptBr) landings.push({ hreflang: "pt-BR", path: ptBr });
  return landings;
}

export function isHindiPath(path: string): boolean {
  return HI_TWINS.some(pair => pair.hi === path);
}

export function isSpanishPath(path: string): boolean {
  return ES_TWINS.some(pair => pair.es === path);
}

export function isPtBrPath(path: string): boolean {
  return PT_BR_TWINS.some(pair => pair.ptBr === path);
}

/** The English route for any page in a localized cluster, or undefined. */
function englishRouteFor(path: string): string | undefined {
  for (const pair of HI_TWINS) if (pair.en === path || pair.hi === path) return pair.en;
  for (const pair of ES_TWINS) if (pair.en === path || pair.es === path) return pair.en;
  for (const pair of PT_BR_TWINS) if (pair.en === path || pair.ptBr === path) return pair.en;
  return undefined;
}

/** hreflang entries for a route in a localized cluster (self included), or undefined. */
export function hreflangFor(path: string): readonly Hreflang[] | undefined {
  const en = englishRouteFor(path);
  if (!en) return undefined;
  const entries: Hreflang[] = [{ hreflang: "en", path: en }];
  const hi = HI_TWINS.find(pair => pair.en === en)?.hi;
  if (hi) entries.push({ hreflang: "hi", path: hi });
  const es = ES_TWINS.find(pair => pair.en === en)?.es;
  if (es) entries.push({ hreflang: "es", path: es });
  const ptBr = PT_BR_TWINS.find(pair => pair.en === en)?.ptBr;
  if (ptBr) entries.push({ hreflang: "pt-BR", path: ptBr });
  entries.push({ hreflang: "x-default", path: en });
  return entries;
}

/**
 * The languages a reader on `path` may switch to (I18N-language-control, D-1300): the route's own
 * translated twins from the one cluster table, and for every live language the route has no page in,
 * that language's landing. The current route is never linked to itself and no path is ever invented.
 */
export function languageLinksFor(path: string): readonly LanguageLink[] {
  const link = (hreflang: LanguageLink["hreflang"], target: string): LanguageLink => ({ hreflang, endonym: endonymFor(hreflang), path: target });
  const entries = (hreflangFor(path) ?? []).filter(
    (entry): entry is { readonly hreflang: LanguageLink["hreflang"]; readonly path: string } => entry.hreflang !== "x-default",
  );
  const links: LanguageLink[] = [];
  const offered = new Set<LanguageLink["hreflang"]>();
  for (const entry of entries) {
    offered.add(entry.hreflang);
    if (entry.path !== path) links.push(link(entry.hreflang, entry.path));
  }
  for (const landing of liveLandings()) {
    if (offered.has(landing.hreflang) || landing.path === path) continue;
    links.push(link(landing.hreflang, landing.path));
  }
  return links;
}
