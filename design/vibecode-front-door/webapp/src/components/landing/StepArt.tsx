import { ArrowRight, BadgeCheck, Link2, UserRound } from "lucide-react";
import { copy } from "@/lib/copy";

export type StepKind = "paste" | "reasons" | "decide";

const LINE = "h-1.5 rounded-full bg-g-inverse-hairline";

/** Step one as a picture: the bar, with a link in it. */
function PasteArt() {
  return (
    <div className="flex h-11 w-full items-center gap-2.5 rounded-g-tile border border-g-inverse-hairline pl-3 pr-1.5">
      <Link2 className="size-4 shrink-0 text-g-inverse-muted" strokeWidth={1.75} />
      <span className={`${LINE} flex-1`} />
      <span className="grid size-8 shrink-0 place-items-center rounded-g-control bg-g-ink-inverse text-g-ink">
        <ArrowRight className="size-4" strokeWidth={2} />
      </span>
    </div>
  );
}

/** Step two: three short reasons. */
function ReasonsArt() {
  return (
    <div className="grid w-full gap-3">
      {["w-4/5", "w-3/5", "w-2/3"].map((width) => (
        <span key={width} className="flex items-center gap-3">
          <span className="size-1.5 shrink-0 rounded-full bg-g-ink-inverse" />
          <span className={`${LINE} ${width}`} />
        </span>
      ))}
    </div>
  );
}

/** Step three: a verified employee, and their two choices. */
function DecideArt() {
  return (
    <div className="grid w-full gap-3.5">
      <div className="flex items-center gap-3">
        <span className="relative grid size-9 shrink-0 place-items-center rounded-full border border-g-inverse-hairline">
          <UserRound className="size-4 text-g-inverse-muted" strokeWidth={1.75} />
          <BadgeCheck className="absolute -bottom-1 -right-1.5 size-4 fill-g-ink text-g-ink-inverse" strokeWidth={1.75} />
        </span>
        <span className={`${LINE} w-24`} />
      </div>
      <div className="flex gap-2">
        <span className="rounded-g-keycap bg-g-ink-inverse px-3 py-1 text-g-meta text-g-ink">{copy.story.accept}</span>
        <span className="rounded-g-keycap border border-g-inverse-hairline px-3 py-1 text-g-meta text-g-inverse-muted">{copy.story.pass}</span>
      </div>
    </div>
  );
}

/**
 * How it goes, drawn instead of written: each step is a small piece of the
 * product's own screen. Decoration for the caption under it, so it is hidden
 * from screen readers.
 */
export function StepArt({ kind }: { kind: StepKind }) {
  return (
    <div aria-hidden="true" className="grid h-36 place-items-center rounded-g-popover border border-g-inverse-hairline px-6" data-testid={`step-art-${kind}`}>
      <div className="w-full max-w-52">{kind === "paste" ? <PasteArt /> : kind === "reasons" ? <ReasonsArt /> : <DecideArt />}</div>
    </div>
  );
}
