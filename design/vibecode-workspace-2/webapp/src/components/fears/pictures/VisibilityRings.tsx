import { EyeOff } from "lucide-react";
import type { ReactNode } from "react";

import { VerifiedMark } from "@/components/goal/VerifiedMark";
import { copy } from "@/lib/copy";

const text = copy.art.rings;

function Ring({ label, sees, mark }: { label: string; sees: string; mark?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
      <span className="inline-flex items-center gap-1.5 text-g-label text-g-ink">
        {mark}
        {label}
      </span>
      <span className="text-g-meta text-g-ink-3">{sees}</span>
    </div>
  );
}

/** "My boss will find out": who can see what, from everyone (nothing) inwards to the one who accepts. */
export function VisibilityRings() {
  return (
    <div className="w-full max-w-[460px] rounded-g-popover border border-dashed border-g-control-edge p-3 gdesk:p-4">
      <Ring label={text.everyone} sees={text.everyoneSees} mark={<EyeOff aria-hidden="true" className="size-4 text-g-ink-3" />} />
      <div className="mt-3 rounded-g-tile border border-g-hairline bg-g-surface p-3 gdesk:p-4">
        <Ring label={text.company} sees={text.companySees} mark={<VerifiedMark />} />
        <div className="mt-3 rounded-g-tile border border-g-ink bg-g-surface p-3 gdesk:p-4">
          <Ring label={text.one} sees={text.oneSees} />
        </div>
      </div>
    </div>
  );
}
