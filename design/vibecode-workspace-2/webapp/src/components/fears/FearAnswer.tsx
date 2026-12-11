import { copy, type Fear } from "@/lib/copy";

/**
 * The words behind a fear, shown only when its card is pressed: one line with
 * the true part first, and under it anything smaller that has to be said (a
 * limit we admit, or the product's exact money words). It opens across the
 * whole grid, right under the row its card is in.
 */
export function FearAnswer({ fear }: { fear: Fear }) {
  return (
    <div
      id={`answer-${fear.id}`}
      role="region"
      aria-label={copy.fears.answerLabel(fear.fear)}
      data-testid={`answer-${fear.id}`}
      className="col-span-full -mt-3 animate-g-settle rounded-g-tile bg-g-surface-sunken px-4 py-4 gdesk:-mt-4 gdesk:px-6 gdesk:py-5"
    >
      <p className="max-w-sw-read text-g-body text-g-ink">{fear.line}</p>
      {fear.small?.map((line) => (
        <p key={line} className="mt-1.5 max-w-sw-read text-g-meta font-normal text-g-ink-3">
          {line}
        </p>
      ))}
    </div>
  );
}
