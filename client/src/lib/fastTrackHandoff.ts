/**
 * D-017 hand-off: a referrer's personal link (/fast/:code or
 * /refer/:company/:alias) must keep the chosen referrer and the job link
 * through /start → /request → /ask and sign-in, so the ask goes to that
 * referrer, not the whole company. The server already routes an ask carrying
 * fastTrackCode (or fastTrackCompanySlug+fastTrackAlias) to the link's owner;
 * these helpers keep the URL parameters alive across the /request → /ask
 * redirect and turn them into the ask payload's fields.
 */
export type FastTrackAskFields =
  | { fastTrackCode: string }
  | { fastTrackCompanySlug: string; fastTrackAlias: string }
  | Record<string, never>;

/** The ask payload fields a URL's search string carries (at most one link). */
export function fastTrackAskFields(search: string): FastTrackAskFields {
  const params = new URLSearchParams(search);
  const fastTrackCode = params.get("fast")?.trim();
  if (fastTrackCode) return { fastTrackCode };
  const fastTrackCompanySlug = params.get("referCompany")?.trim();
  const fastTrackAlias = params.get("referAlias")?.trim();
  if (fastTrackCompanySlug && fastTrackAlias) return { fastTrackCompanySlug, fastTrackAlias };
  return {};
}

/** The query fields a /request → /ask hand-off may carry; a /jobs search query is never one. */
export const ASK_HANDOFF_KEYS = ["fast", "referCompany", "referAlias", "post"] as const;

/** /request → /ask keeps only the hand-off parameters it was handed (D-954). */
export function askRedirectTarget(search: string): string {
  const params = new URLSearchParams(search);
  const kept = new URLSearchParams();
  params.forEach((value, key) => {
    if ((ASK_HANDOFF_KEYS as readonly string[]).includes(key)) kept.append(key, value);
  });
  const query = kept.toString();
  return query ? `/ask?${query}` : "/ask";
}
