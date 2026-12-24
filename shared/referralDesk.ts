/**
 * The referral desk pitch (D-553, docs/plans/DESK-strategy.md; REFERRER-desk-pitch).
 *
 * SkipWait is a referral desk for employees: the one place they send everyone
 * who asks them for a referral. Every referrer surface leads with this sentence,
 * so it lives here once and cannot drift between `/refer`, referrer home, the
 * DM kit and the founder outreach script.
 *
 * What it may never say (docs/POSITIONING.md "Words", docs/TRUST.md, D-323,
 * D-153): no payout or bonus, no employer approval or endorsement, and no
 * promise of a yes, an interview or a job.
 */
export const REFERRAL_DESK_PITCH = "Getting referral requests in your DMs? Send them your SkipWait link.";

/** The same sentence broken for a two-line display heading: the question, then the answer. */
export const REFERRAL_DESK_PITCH_LINES = [
  "Getting referral requests in your DMs?",
  "Send them your SkipWait link.",
] as const;
