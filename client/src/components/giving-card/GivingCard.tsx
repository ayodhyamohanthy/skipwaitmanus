// GIVING-card (D-557): the public giving card. Shows only real counts from the strict contract,
// each with what backs it (verified or reported), and never a rank, score or badge (D-176).
import {
  GIVING_CARD_NEVER_RANKED_LINE, GIVING_CARD_PROOF_LINE, givingCardBackingText, givingCardCountLabel,
  givingCardHeadline, type GivingCard as GivingCardData,
} from "@shared/givingCard";
import { cn } from "@/lib/utils";

const METRICS = ["referred", "interviews", "hired"] as const;

export function GivingCard({ card, showPrivacyLine = false, className }: {
  card: GivingCardData;
  showPrivacyLine?: boolean;
  className?: string;
}) {
  return (
    <section aria-label="Giving record" data-giving-card className={cn("rounded-[10px] border border-g-hairline p-4", className)}>
      <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">GIVING RECORD</p>
      <p className="mt-2 text-g-body leading-[1.5] text-g-ink">{givingCardHeadline(card)}</p>
      <ul className="mt-3 grid gap-1 text-g-meta text-g-ink-2">
        {METRICS.map(key => (
          <li key={key} data-giving-card-backing={key}>
            {givingCardCountLabel(key)}: <span className="text-g-ink">{givingCardBackingText(card.counts[key])}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-g-meta leading-[1.6] text-g-ink-3">{GIVING_CARD_PROOF_LINE}</p>
      {showPrivacyLine ? <p className="mt-1 text-g-meta leading-[1.6] text-g-ink-3">{GIVING_CARD_NEVER_RANKED_LINE}</p> : null}
    </section>
  );
}
