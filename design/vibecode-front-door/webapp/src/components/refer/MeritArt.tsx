import { Check, X } from "lucide-react";
import { copy } from "@/lib/copy";

const text = copy.refer.band;
const FRAME = "relative grid h-36 place-items-center rounded-g-popover border border-g-inverse-hairline px-6";
const LINE = "h-1.5 rounded-full bg-g-inverse-hairline";

/** What this is not: the same message, sent to everyone. */
function SprayArt() {
  return (
    <div aria-hidden="true" className={FRAME} data-testid="merit-art-spray">
      <div className="relative h-20 w-40 opacity-60">
        {[0, 1, 2, 3, 4].map((index) => (
          <span
            key={index}
            className="absolute flex h-9 w-28 items-center rounded-g-tile border border-g-inverse-hairline bg-g-ink px-3"
            style={{ left: `${index * 11}px`, top: `${index * 10}px` }}
          >
            <span className={`${LINE} w-full`} />
          </span>
        ))}
      </div>
      <X className="absolute right-4 top-4 size-5 text-g-inverse-muted" strokeWidth={1.75} />
    </div>
  );
}

/** What it is: one request for one role, with its reasons, for one person to judge. */
function OneRequestArt() {
  return (
    <div aria-hidden="true" className={FRAME} data-testid="merit-art-one">
      <div className="grid w-full max-w-44 gap-3 rounded-g-tile border border-g-ink-inverse p-4">
        <span className="h-1.5 w-2/5 rounded-full bg-g-ink-inverse" />
        {["w-4/5", "w-3/5"].map((width) => (
          <span key={width} className="flex items-center gap-2.5">
            <span className="size-1.5 shrink-0 rounded-full bg-g-ink-inverse" />
            <span className={`${LINE} ${width}`} />
          </span>
        ))}
      </div>
      <Check className="absolute right-4 top-4 size-5 text-g-ink-inverse" strokeWidth={1.75} />
    </div>
  );
}

/** Spray beside merit, as two pictures with a caption each. */
export function MeritArt() {
  return (
    <ul className="grid gap-8 gdesk:grid-cols-2">
      <li>
        <SprayArt />
        <p className="mt-4 text-sw-step text-g-inverse-muted line-through decoration-g-inverse-muted">{text.spray}</p>
      </li>
      <li>
        <OneRequestArt />
        <p className="mt-4 text-sw-step">{text.merit}</p>
      </li>
    </ul>
  );
}
