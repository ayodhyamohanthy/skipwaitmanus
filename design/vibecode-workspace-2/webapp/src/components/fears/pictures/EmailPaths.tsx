import { Building2, Mail, X } from "lucide-react";

import { copy } from "@/lib/copy";
import { Tile } from "./parts";

const text = copy.art.email;

/**
 * "My employer will see I'm on this": where a work email leads. One line goes
 * to your own inbox, carrying one code. The line to your employer is cut.
 */
export function EmailPaths() {
  return (
    <div className="w-full max-w-[420px]">
      <Tile className="p-4">
        <p className="text-g-meta text-g-ink-3">{text.field}</p>
        <div aria-hidden="true" className="mt-2 flex h-10 items-center gap-1.5 rounded-g-control border border-g-control-edge px-3">
          <span className="sw-line w-12" />
          <span className="text-g-meta text-g-ink-3">@</span>
          <span className="sw-line w-20" />
        </div>
      </Tile>

      <ul className="ml-6 border-l border-g-ink">
        <li className="flex items-center gap-3 pt-5">
          <span aria-hidden="true" className="h-px w-5 shrink-0 bg-g-ink" />
          <Mail aria-hidden="true" className="size-4 shrink-0 text-g-ink" />
          <span className="text-g-label text-g-ink">{text.inbox}</span>
          <span className="ml-auto flex items-center gap-2 text-g-meta text-g-ink-3">
            {text.code}
            <span aria-hidden="true" className="hidden gap-0.5 gdesk:flex">
              {Array.from({ length: 6 }, (_, index) => (
                <span key={index} className="size-1.5 rounded-full bg-g-ink" />
              ))}
            </span>
          </span>
        </li>
      </ul>
      <ul className="ml-6 border-l border-dashed border-g-control-edge">
        <li className="flex items-center gap-3 pt-5">
          <span aria-hidden="true" className="flex w-5 shrink-0 items-center">
            <span className="sw-join-x flex-1" />
            <X className="size-3.5 shrink-0 text-g-ink" />
          </span>
          <Building2 aria-hidden="true" className="size-4 shrink-0 text-g-ink-3" />
          <span className="text-g-label text-g-ink-2">{text.employer}</span>
          <span className="ml-auto text-g-meta text-g-ink-3">{text.nothing}</span>
        </li>
      </ul>
    </div>
  );
}
