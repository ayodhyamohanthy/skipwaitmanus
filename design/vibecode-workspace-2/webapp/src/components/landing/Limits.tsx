import { X } from "lucide-react";

import { sideCopy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

/**
 * What nobody here can promise, said out loud. A page that lists its own
 * limits is the one a sceptic can believe about everything else.
 */
export function Limits({ side }: { side: Side }) {
  return (
    <ul className="mt-8 border-t border-g-hairline glap:mt-10">
      {sideCopy[side].limits.map((limit) => (
        <li key={limit.word} className="flex gap-3 border-b border-g-hairline py-4">
          <X aria-hidden="true" className="mt-1 size-4 shrink-0 text-g-ink" />
          <div>
            <p className="text-sw-step text-g-ink">{limit.word}</p>
            <p className="mt-1 text-g-meta text-g-ink-3">{limit.line}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
