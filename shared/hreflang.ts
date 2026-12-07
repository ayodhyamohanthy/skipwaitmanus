/**
 * English and Hindi twins. One table drives the <html lang>, the hreflang links
 * in the prerendered head and the client head, and the visible twin link on each
 * page, so a pair cannot be declared on one side only (search engines ignore one-way pairs).
 * No IP redirect: every visitor gets the URL they asked for.
 */
export const HI_TWINS: readonly { readonly en: string; readonly hi: string }[] = [
  { en: "/how-to-ask-for-a-referral", hi: "/hi/job-referral-kaise-maange" },
  { en: "/choosing-a-job-referral-platform", hi: "/hi/job-referral-platform" },
];

export type Hreflang = { readonly hreflang: "en" | "hi" | "x-default"; readonly path: string };

export function isHindiPath(path: string): boolean {
  return HI_TWINS.some(pair => pair.hi === path);
}

/** hreflang entries for a route that has a twin (self included), or undefined. */
export function hreflangFor(path: string): readonly Hreflang[] | undefined {
  const pair = HI_TWINS.find(item => item.en === path || item.hi === path);
  if (!pair) return undefined;
  return [
    { hreflang: "en", path: pair.en },
    { hreflang: "hi", path: pair.hi },
    { hreflang: "x-default", path: pair.en },
  ];
}
