// Reads what a person pasted into the bar and says whether it can be handed to
// the request form as a job link. Only the address is looked at, here in the
// browser: no careers site is asked anything.

export type JobLinkResult = { ok: true; url: string } | { ok: false; reason: "empty" | "incomplete" };

/** The first thing in the text that looks like a web address, tidied. */
function firstAddress(text: string): string | null {
  const match = text.match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#][^\s<>"']*)?/i);
  if (!match) return null;
  // A link pasted from a sentence often carries the sentence's own punctuation.
  return match[0].replace(/[).,;:!?]+$/, "");
}

export function readJobLink(input: string): JobLinkResult {
  const text = input.trim();
  if (!text) return { ok: false, reason: "empty" };

  const address = firstAddress(text);
  if (!address) return { ok: false, reason: "incomplete" };

  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`);
    // The request form only takes https links.
    url.protocol = "https:";
    if (!url.hostname.includes(".")) return { ok: false, reason: "incomplete" };
    return { ok: true, url: url.toString() };
  } catch {
    return { ok: false, reason: "incomplete" };
  }
}
