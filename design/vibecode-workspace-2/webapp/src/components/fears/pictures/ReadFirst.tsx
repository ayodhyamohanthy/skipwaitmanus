import { Lock } from "lucide-react";
import type { ReactNode } from "react";

import { copy } from "@/lib/copy";
import { Tile } from "./parts";

const text = copy.art.read;

function Step({ number, label, children }: { number: number; label: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 border-b border-g-hairline px-4 py-3.5">
      <span className="font-g-mono text-g-mono text-g-ink-3">{number}</span>
      <span className="text-g-label text-g-ink">{label}</span>
      <span aria-hidden="true" className="ml-auto flex items-center">
        {children}
      </span>
    </li>
  );
}

/** "It's my name": the order things happen in. You read first; nothing opens, and nothing is decided, before that. */
export function ReadFirst() {
  return (
    <Tile className="w-full max-w-[380px] border-g-control-edge">
      <ol>
        <Step number={1} label={text.role}>
          <span className="block h-2.5 w-20 rounded-[2px] bg-g-ink-2" />
        </Step>
        <Step number={2} label={text.note}>
          <span className="block w-20 space-y-1.5">
            <span className="sw-line w-full" />
            <span className="sw-line w-2/3" />
          </span>
        </Step>
        <Step number={3} label={text.decide}>
          <span className="flex gap-1.5">
            <span className="rounded-g-keycap border border-g-ink px-2 py-0.5 text-g-meta text-g-ink">{copy.stage.accept}</span>
            <span className="rounded-g-keycap border border-g-ink px-2 py-0.5 text-g-meta text-g-ink">{copy.stage.pass}</span>
          </span>
        </Step>
      </ol>
      <p className="flex items-center gap-2 px-4 py-3.5 text-g-meta text-g-ink-3">
        <Lock aria-hidden="true" className="size-3.5 shrink-0" />
        {text.locked}
      </p>
    </Tile>
  );
}
