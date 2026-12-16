import { z } from "zod";

/*
 * REFER-honest-vouch (D-511): when a referrer accepts, they say how they know the seeker. The answer is stored with
 * that acceptance (referralTransitionEvents.vouchBasis, 0148) and goes to their own referral packet as the honest
 * answer to the employer form's "How do you know this person?". It is never shown to the seeker or another
 * referrer and never ranks or scores anyone. Neither answer is preselected or inferred; a stored null (every
 * acceptance before 0148) means unanswered, never a guessed choice.
 */
export const REFERRAL_VOUCH_BASES = ["known_work", "profile_match"] as const;
export const vouchBasisSchema = z.enum(REFERRAL_VOUCH_BASES);
export type VouchBasis = z.infer<typeof vouchBasisSchema>;

/** The question both the accept step and the packet ask, in the employer form's own words. */
export const VOUCH_QUESTION = "How do you know this person?";

/** A new acceptance without an answer is refused; a page from before this question (cached or mid-deploy) is told to reload. */
export const VOUCH_REQUIRED_ERROR = "Choose how you know this person before accepting. If you don’t see that question, reload the page.";

const LABELS: Readonly<Record<VouchBasis, string>> = {
  known_work: "I know their work",
  profile_match: "Profile match: I haven’t worked with them",
};

/** A new acceptance's answer: exactly one known value, or null (refused before any state change). */
export function parseVouchBasis(value: unknown): VouchBasis | null {
  const parsed = vouchBasisSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A stored answer: legacy null or any text outside the contract reads as unanswered. */
export function readStoredVouchBasis(value: string | null | undefined): VouchBasis | null {
  return parseVouchBasis(value);
}

export function vouchLabel(basis: VouchBasis): string {
  return LABELS[basis];
}

/** The packet's copyable answer: the referrer's own words, as a sentence for the form. */
export function vouchFormAnswer(basis: VouchBasis): string {
  return `${LABELS[basis]}.`;
}

/** Consent-gated, field-free count, sent only after the server confirms a new acceptance (never a replay). */
export function vouchChoiceCountEvent(basis: VouchBasis): `referral_vouch_${VouchBasis}` {
  return `referral_vouch_${basis}`;
}
