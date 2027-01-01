// Verbatim copy from design/goal-ui/content.json "shareImpact" (sync-pinned by shareImpactCard.test.ts).
// PERF-phone-budget-2500-next: kept in its own module so the impact card does not pull the whole design
// deck into every route's chunk graph.
export const SHARE_IMPACT_COPY = {
  heading: "Your impact, shareable",
  intro: "A card for your bio or your next post. Screen name only - no seeker ever appears.",
  verifiedLine: "{screenName} · Verified at {company}",
  referredBig: "{count} referrals",
  referredBigOne: "{count} referral",
  referredBigZero: "No referrals",
  referredLine: "into {company} this month.",
  medianReplyValue: "{hours}h",
  medianReplyLabel: "median first reply, all time",
  acceptRateValue: "{pct}%",
  acceptRateLabel: "requests accepted, all time",
  copyText: "Copy card as text",
  copyLinkedIn: "Copy for LinkedIn",
  copied: "Copied.",
  note: "Your numbers are real and yours. Seeker names never appear, and sharing is always your choice.",
} as const;
