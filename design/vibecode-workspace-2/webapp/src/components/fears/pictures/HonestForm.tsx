import { Building2 } from "lucide-react";

import { copy } from "@/lib/copy";
import { Tile } from "./parts";

const text = copy.art.form;

/**
 * "I can only refer people I know": a company's own referral form, with the
 * question it usually asks and the honest answer written in.
 */
export function HonestForm() {
  return (
    <Tile className="w-full max-w-[420px] p-4 gdesk:p-5">
      <p className="flex items-center gap-2 text-g-meta text-g-ink-3">
        <Building2 aria-hidden="true" className="size-4" />
        {text.title}
      </p>
      <div className="mt-4">
        <p className="text-g-meta text-g-ink-2">{text.candidate}</p>
        <div aria-hidden="true" className="mt-1.5 flex h-10 items-center rounded-g-control border border-g-hairline px-3">
          <span className="sw-line w-28" />
        </div>
      </div>
      <div className="mt-3">
        <p className="text-g-meta text-g-ink-2">{text.question}</p>
        <p className="mt-1.5 rounded-g-control border border-g-control-edge px-3 py-2.5 text-g-body text-g-ink">
          {text.answer}
          <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-px translate-y-0.5 bg-g-ink" />
        </p>
      </div>
    </Tile>
  );
}
