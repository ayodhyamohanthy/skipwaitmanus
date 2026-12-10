import { ArrowRight } from "lucide-react";

import { copy } from "@/lib/copy";
import { Tile } from "./parts";

const text = copy.art.same;

/**
 * "This is selling referrals": both answers lead to the same charge. If a yes
 * and a pass cost the job seeker the same, nobody can be paying for a yes.
 */
export function SameEitherWay() {
  return (
    <div className="flex items-center justify-center">
      <div className="flex flex-col gap-5">
        <span className="flex h-10 w-24 items-center justify-center rounded-g-control border border-g-ink bg-g-surface text-g-label text-g-ink">{copy.stage.accept}</span>
        <span className="flex h-10 w-24 items-center justify-center rounded-g-control border border-g-ink bg-g-surface text-g-label text-g-ink">{copy.stage.pass}</span>
      </div>
      <span aria-hidden="true" className="ml-2 block h-[60px] w-4 rounded-r-g-control border-y border-r border-g-ink" />
      <span aria-hidden="true" className="flex w-6 items-center text-g-ink gdesk:w-10">
        <span className="h-px flex-1 bg-current" />
        <ArrowRight className="-ml-2 size-4 shrink-0" />
      </span>
      <Tile className="ml-2 max-w-[150px] p-3.5">
        <p className="text-g-meta text-g-ink-3">{text.who}</p>
        <p className="mt-1 text-g-label text-g-ink">{text.charge}</p>
      </Tile>
    </div>
  );
}
