// Referrer rewards, first slice: the badge and status a referrer sees for what they have actually delivered.
// It renders from the impact summary the home already loaded, so it adds no request and no table.
import { deriveReferrerReward, type ReferrerImpactCounts } from "@shared/referrerReward";

export function ReferrerRewardBadge({ impact }: { impact: ReferrerImpactCounts | null | undefined }) {
  const reward = deriveReferrerReward(impact);
  if (!reward) return null;
  return (
    <section data-testid="referrer-reward-badge" aria-label="Your referral record" className="mt-5 rounded-g-tile border border-g-hairline p-4">
      <p className="flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
        <span data-testid="referrer-reward-level" className="rounded-full border border-g-hairline px-2 py-0.5 text-g-label text-g-ink">{reward.badge}</span>
        <span data-testid="referrer-reward-status">{reward.status}</span>
      </p>
      {reward.next ? <p className="mt-2 text-g-meta text-g-ink-3">{reward.next}</p> : null}
    </section>
  );
}
