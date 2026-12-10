import { Undo2 } from "lucide-react";

import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";

const text = copy.art.charge;

const STEPS: ReadonlyArray<{ label: string; cost: string }> = [
  { label: text.waiting, cost: text.waitingCost },
  { label: text.seen, cost: text.seenCost },
  { label: text.answered, cost: text.answeredCost },
];

/**
 * "I'll pay and get ignored": when a request costs something. Hollow means
 * nothing is used yet; ink means charged, and it is the same charge whether
 * the answer is a yes or a pass.
 */
export function ChargeTimeline() {
  return (
    <div className="w-full max-w-[540px]">
      <ol className="flex flex-col gdesk:flex-row">
        {STEPS.map((step, index) => (
          <li key={step.label} className="flex gap-3 pb-5 last:pb-0 gdesk:flex-1 gdesk:flex-col gdesk:pb-0 gdesk:pr-3">
            <span aria-hidden="true" className="relative flex shrink-0 gdesk:w-full gdesk:items-center">
              <span className={cn("z-10 mt-1 size-3 shrink-0 rounded-full border border-g-ink gdesk:mt-0", index === 0 ? "bg-g-surface" : "bg-g-ink")} />
              {index < STEPS.length - 1 ? <span className="absolute -bottom-5 left-[5.5px] top-4 w-px bg-g-ink gdesk:static gdesk:h-px gdesk:w-auto gdesk:flex-1" /> : null}
            </span>
            <span>
              <span className="block text-g-label text-g-ink">{step.label}</span>
              <span className="block text-g-meta text-g-ink-3">{step.cost}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="mt-5 flex items-center gap-2 border-t border-dashed border-g-control-edge pt-4 text-g-meta text-g-ink">
        <Undo2 aria-hidden="true" className="size-4 shrink-0" />
        {text.withdraw}
      </p>
    </div>
  );
}
