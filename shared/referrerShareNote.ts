// SHARE-note (owner, 3 Jan 2027): "frequent emails to send to their social media networks to share that are
// accepting referrals". One share-ready post a verified referrer can paste on LinkedIn, X or WhatsApp, built
// from their own verified link so the words and the door are the same.
//
// What it may say, and nothing more: the referrer is accepting referral requests, the product is a beta still
// being fixed, the employer's own process decides, and nobody pays the referrer. No vetting claim, no
// interview claim, no money claim - the same limits the ask email carries (NOTIFY-referrer-request, D-1115).
//
// Pure and dependency-free: the DM kit and any email job can both build it, and a test needs no database.
export const SHARE_NOTE_MAX_LENGTH = 280;

export type ReferrerShareNote = {
  readonly id: "share_post";
  readonly title: string;
  readonly tag: string;
  readonly text: string;
};

const CANONICAL_LINK = /^https:\/\/skipwait\.me\/refer\/[A-Za-z0-9/_-]+$/;

/**
 * The post a referrer can paste anywhere. Kept inside SHARE_NOTE_MAX_LENGTH so the same text fits X,
 * LinkedIn and WhatsApp without editing; when a long company name overflows, the shorter wording is used
 * rather than a truncated link.
 */
export function buildReferrerShareNote(input: { companyName: string; personalUrl: string }): ReferrerShareNote {
  const company = (input.companyName ?? "").trim();
  const url = (input.personalUrl ?? "").trim();
  if (!company) throw new Error("A company name is required");
  if (!CANONICAL_LINK.test(url)) throw new Error("Use a valid https://skipwait.me referral link");
  const full = `I’m accepting referral requests at ${company} on SkipWait. It’s in beta and still being fixed, but it works: send me the job link and two lines on your fit. Referrals go through the company’s own process and nobody pays me. ${url}`;
  const short = `I’m accepting referral requests at ${company} on SkipWait (in beta). Send me the job link and two lines on your fit: ${url}`;
  return {
    id: "share_post",
    title: "Public post: LinkedIn, X or WhatsApp",
    tag: "Accepting referrals",
    text: full.length <= SHARE_NOTE_MAX_LENGTH ? full : short,
  };
}
