import { Lock } from "lucide-react";

import { Person } from "@/components/goal/Person";
import { VerifiedMark } from "@/components/goal/VerifiedMark";
import { copy } from "@/lib/copy";
import { Lines, Then, Tile } from "./parts";

const text = copy.art.resume;

/** "My resume will get passed around": a locked page with the name struck out, and the one person it opens for. */
export function LockedResume() {
  return (
    <div className="flex flex-col items-center gap-5 gdesk:flex-row gdesk:gap-6">
      <div className="relative">
        <Tile className="w-44 p-4">
          <p className="text-g-meta text-g-ink-3">{text.title}</p>
          <span aria-hidden="true" className="sw-redact mt-3 w-24" />
          <Lines className="mt-4" widths={["w-full", "w-5/6", "w-full", "w-2/3", "w-4/5", "w-1/2"]} />
        </Tile>
        <span className="absolute -bottom-3 -right-3 flex size-10 items-center justify-center rounded-full border border-g-ink bg-g-surface">
          <Lock aria-hidden="true" className="size-4 text-g-ink" />
        </span>
      </div>
      <Then />
      <div className="flex items-center gap-3 gdesk:max-w-[160px] gdesk:flex-col gdesk:items-start">
        <span className="flex items-end gap-1">
          <Person tone="other" />
          <VerifiedMark iconClassName="size-5" />
        </span>
        <p className="text-g-meta text-g-ink">{text.opens}</p>
      </div>
    </div>
  );
}
