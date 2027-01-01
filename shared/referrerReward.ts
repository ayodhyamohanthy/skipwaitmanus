// Referrer rewards, first slice: the badge and status a referrer sees for what they have actually delivered.
// Every number comes from the impact summary the server already keeps (reviewed, approved, introductions,
// interviews, offers). Nothing here counts, estimates or invents: a malformed read returns null and the home
// shows no badge rather than a flattering guess (D-153, D-088).

export type ReferrerImpactCounts = {
  reviewed: number;
  approved: number;
  introductions: number;
  interviews: number;
  offers: number;
};

export type ReferrerRewardLevel = "none" | "reviewing" | "helping" | "introduced" | "interviewed" | "placed";

export type ReferrerReward = {
  level: ReferrerRewardLevel;
  badge: string;
  status: string;
  /** What moves the badge next; null at the top of the ladder, where there is nothing left to promise. */
  next: string | null;
};

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/**
 * The badge is the highest thing the server has actually recorded, in delivery order: offer, interview,
 * introduction, approved request, reviewed request. A later stage never implies an earlier count the server
 * did not report, so each sentence names only its own number.
 */
export function deriveReferrerReward(impact: ReferrerImpactCounts | null | undefined): ReferrerReward | null {
  if (!impact) return null;
  const { reviewed, approved, introductions, interviews, offers } = impact;
  if (![reviewed, approved, introductions, interviews, offers].every(isCount)) return null;
  if (offers > 0) return { level: "placed", badge: "Offer", status: `${plural(offers, "offer", "offers")} from referrals you made.`, next: null };
  if (interviews > 0) return { level: "interviewed", badge: "Interview", status: `${plural(interviews, "interview", "interviews")} from your referrals.`, next: "An offer from a referral you made moves your badge to Offer." };
  if (introductions > 0) return { level: "introduced", badge: "Introduction", status: `${plural(introductions, "introduction", "introductions")} delivered.`, next: "A recorded interview moves your badge to Interview." };
  if (approved > 0) return { level: "helping", badge: "Helping", status: `${plural(approved, "request", "requests")} approved.`, next: "An approved referral counts as an introduction once it reaches the person." };
  if (reviewed > 0) return { level: "reviewing", badge: "Reviewing", status: `${plural(reviewed, "request", "requests")} reviewed.`, next: "Approving a request is what starts a delivery." };
  return { level: "none", badge: "New referrer", status: "No referral requests reviewed yet.", next: "Reviewing your first request starts your record." };
}
