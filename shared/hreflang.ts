/**
 * English pages and their localized twins. One table drives the <html lang>,
 * the hreflang links in the prerendered head and the client head, and the
 * visible twin links on each page, so a variant cannot be declared on one side
 * only (search engines ignore one-way pairs).
 * No IP redirect: every visitor gets the URL they asked for.
 */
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
