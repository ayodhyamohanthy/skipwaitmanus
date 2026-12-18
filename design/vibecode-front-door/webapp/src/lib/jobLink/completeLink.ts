// Turns whatever a person pasted into a complete web link, so nobody is told
// to retype "https://". The same rules as the product's own request form
// (shared/referralUrl.ts in the SkipWait repo): a bare host gets its scheme, a
// link inside other text ("Apply here: https://…") is lifted out, and wrapping
// quotes or brackets are dropped. Anything that cannot become an http(s) link
// comes back unchanged.

// A bare host such as "careers.acme.com", "www.linkedin.com/jobs/view/123" or
// "acme.com:8443/jobs": dot-separated labels ending in a letters-only ending,
// then an optional port, then a path, query, fragment or the end.
const BARE_HOST_LINK = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#]|$)/i;
const EMBEDDED_WEB_LINK = /https?:\/\/[^\s<>"'`]+/i;
const WRAPPING = /^[\s<>"'`({[]+|[\s<>"'`)}\]]+$/g;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

export function parseWebUrl(candidate: string): URL | null {
  try {
    const url = new URL(candidate);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? url : null;
  } catch {
    return null;
  }
}

export function completeJobLink(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return value;
  if (parseWebUrl(trimmed)) return trimmed;

  const embedded = trimmed.match(EMBEDDED_WEB_LINK)?.[0];
  if (embedded) {
    // Sentence punctuation after a pasted link is not part of it; a closing
    // bracket is kept only when the link opened one.
    let link = embedded.replace(TRAILING_PUNCTUATION, "");
    while (/[)\]}]$/.test(link) && !/[([{]/.test(link)) link = link.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
    if (parseWebUrl(link)) return link;
  }

  const bare = trimmed.replace(TRAILING_PUNCTUATION, "").replace(WRAPPING, "").replace(TRAILING_PUNCTUATION, "");
  if (/\s/.test(bare)) {
    // Text around a "www." link without its scheme ("Apply here: www.acme.com/jobs/1").
    const www = bare.match(/(?:^|[\s(<"'`])(www\.[^\s<>"'`]+)/i)?.[1]?.replace(/[.,;:!?)\]}]+$/, "");
    const completed = www && BARE_HOST_LINK.test(www) ? `https://${www}` : null;
    return completed && parseWebUrl(completed) ? completed : value;
  }

  const withScheme = bare.startsWith("//") ? `https:${bare}` : BARE_HOST_LINK.test(bare) ? `https://${bare}` : null;
  return withScheme && parseWebUrl(withScheme) ? withScheme : value;
}

/** True when the person typed or pasted an explicit web scheme somewhere in the text. */
export function hasExplicitScheme(value: string): boolean {
  return /https?:\/\//i.test(value) || value.trim().startsWith("//");
}
