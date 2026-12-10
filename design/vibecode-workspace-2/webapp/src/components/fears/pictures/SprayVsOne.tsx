import { FileText, Lock } from "lucide-react";

import { copy } from "@/lib/copy";
import { Tile } from "./parts";

const text = copy.art.spray;

/** "I'll be flooded with strangers": a pile of the same message, struck out, beside the one request that reaches you. */
export function SprayVsOne() {
  return (
    <div className="flex w-full max-w-[480px] items-end justify-center gap-6 gdesk:gap-14">
      <div className="flex flex-col items-center">
        <div aria-hidden="true" className="relative h-[104px] w-[132px]">
          {[0, 1, 2, 3, 4].map((index) => (
            <span
              key={index}
              style={{ top: index * 14, left: index * 8 }}
              className="absolute flex h-12 w-[100px] flex-col justify-center gap-1.5 rounded-g-control border border-g-soft-edge bg-g-surface px-2.5"
            >
              <span className="sw-line w-full" />
              <span className="sw-line w-2/3" />
            </span>
          ))}
          <span className="absolute left-[-8%] top-1/2 h-px w-[116%] -rotate-[32deg] bg-g-ink" />
        </div>
        <p className="mt-4 text-g-meta text-g-ink-3 line-through decoration-g-ink">{text.spray}</p>
      </div>

      <div className="flex flex-col items-center">
        <Tile className="w-[150px] border-g-control-edge p-3">
          <div aria-hidden="true">
            <span className="block h-2.5 w-20 rounded-[2px] bg-g-ink-2" />
            <div className="mt-3 space-y-1.5">
              <span className="sw-line w-full" />
              <span className="sw-line w-4/5" />
            </div>
            <div className="mt-3 flex items-center gap-1.5 text-g-ink-3">
              <FileText className="size-3.5 shrink-0" />
              <span className="sw-line flex-1" />
              <Lock className="size-3.5 shrink-0 text-g-ink" />
            </div>
          </div>
        </Tile>
        <p className="mt-4 max-w-[150px] text-center text-g-meta text-g-ink">{text.one}</p>
      </div>
    </div>
  );
}
