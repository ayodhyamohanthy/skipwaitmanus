import { BadgeCheck, Mail } from "lucide-react";

import { copy } from "@/lib/copy";
import { Then, Tile } from "./parts";

const text = copy.art.verify;

/** "Nobody real is there": a work email, one code sent to it, and only then the verified mark. */
export function VerifySteps() {
  return (
    <div className="flex w-full max-w-[540px] flex-col items-center gap-3 gdesk:flex-row">
      <Tile className="w-full p-4 gdesk:flex-1">
        <p className="flex items-center gap-2 text-g-meta text-g-ink-3">
          <Mail aria-hidden="true" className="size-4" />
          {text.email}
        </p>
        <div aria-hidden="true" className="mt-3 flex h-5 items-center gap-1.5">
          <span className="sw-line w-10" />
          <span className="text-g-meta text-g-ink-3">@</span>
          <span className="sw-line w-16" />
        </div>
      </Tile>
      <Then />
      <Tile className="w-full p-4 gdesk:flex-1">
        <p className="text-g-meta text-g-ink-3">{text.code}</p>
        <div aria-hidden="true" className="mt-3 flex gap-1">
          {Array.from({ length: 6 }, (_, index) => (
            <span key={index} className="flex size-5 items-center justify-center rounded-g-keycap border border-g-control-edge">
              <span className="size-1 rounded-full bg-g-ink" />
            </span>
          ))}
        </div>
      </Tile>
      <Then />
      <div className="flex shrink-0 flex-col items-center gap-1 px-1 text-g-trust">
        <BadgeCheck aria-hidden="true" className="size-9" strokeWidth={1.5} />
        <span className="text-g-label">{text.verified}</span>
      </div>
    </div>
  );
}
