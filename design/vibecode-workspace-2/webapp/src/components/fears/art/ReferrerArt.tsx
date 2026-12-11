import { Building2, Mail, X } from "lucide-react";
import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";
import { Bar, Brand, Coin, Dash, Flow, Keycap, Num, Tile, Who } from "./parts";

/**
 * "My company will fire me": two referral policies. One carries the rule, and
 * the answer to it is to pass. The other does not, and the call is yours.
 * Nobody here knows which one is yours.
 */
export function PolicyArt() {
  return (
    <span className="flex items-start gap-4">
      <span className="grid justify-items-center gap-2">
        <span className="grid h-[70px] w-[62px] content-start gap-1.5 rounded-g-tile border border-g-soft-edge bg-g-surface p-2">
          <Bar className="w-full" />
          <span className="grid gap-1 border-l-2 border-g-ink py-0.5 pl-1.5">
            <span className="block h-1.5 w-8 rounded-full bg-g-ink" />
            <span className="block h-1.5 w-5 rounded-full bg-g-ink" />
          </span>
          <Bar className="w-4/5" />
          <Bar className="w-3/5" />
        </span>
        <Keycap>{copy.story.pass}</Keycap>
      </span>
      <span className="grid justify-items-center gap-2">
        <span className="grid h-[70px] w-[62px] content-start gap-1.5 rounded-g-tile border border-g-soft-edge bg-g-surface p-2">
          <Bar className="w-full" />
          <Bar className="w-3/5" />
          <Bar className="w-full" />
          <Bar className="w-4/5" />
          <Bar className="w-2/3" />
        </span>
        <span className="py-0.5 text-g-meta text-g-ink">{copy.fears.art.yourCall}</span>
      </span>
    </span>
  );
}

// How far each sheet sits off the pile's edge, bottom to top. One slot is
// empty: its sheet is the one in front of a person.
const SHEETS: readonly number[] = [0, 4, -3, 3, -4, 2, 5, -2, 0];
const PICKED = 4;

/** "Only refer people you know": the pile, and the one request someone inside reads on its merit. */
export function PileArt() {
  return (
    <span className="flex items-center gap-2">
      <span className="relative block h-[80px] w-[84px]">
        {SHEETS.map((offset, index) => (
          <span
            key={index}
            style={{ bottom: index * 9, left: 6 + offset }}
            className={cn("absolute block h-[6px] w-[72px] rounded-[2px] border", index === PICKED ? "border-dashed border-g-control-edge" : "border-g-soft-edge bg-g-surface-sunken")}
          />
        ))}
      </span>
      <Dash />
      <span className="grid w-[46px] gap-1.5 rounded-g-keycap border border-g-ink bg-g-surface p-2">
        <span className="block h-1.5 w-5 rounded-full bg-g-ink" />
        <Bar className="w-full" />
        <Bar className="w-2/3" />
      </span>
    </span>
  );
}

/** "What's in it for me?": nothing reaches you from SkipWait. Your employer's own programme is drawn apart, because it is theirs. */
export function GainArt() {
  return (
    <span className="grid w-[156px] gap-2.5">
      <span className="flex items-center gap-1.5">
        <Brand />
        <Dash className="flex-1" />
        <Coin struck />
        <Dash className="flex-1" />
        <Who you verified />
      </span>
      <span className="flex items-center gap-1.5">
        <Tile>
          <Building2 className="size-4 text-g-ink-3" strokeWidth={1.75} />
        </Tile>
        <Flow kind="apart" />
        <Who you verified />
      </span>
    </span>
  );
}

/** "I'll be flooded with strangers": at most one a day. */
export function FloodArt() {
  return (
    <span className="grid justify-items-center gap-3">
      <Mail className="size-8 text-g-ink" strokeWidth={1.25} />
      <span className="flex gap-1">
        {[0, 1, 2, 3, 4, 5, 6].map((day) => (
          <span key={day} className="grid size-[18px] place-items-center rounded-[3px] border border-g-soft-edge bg-g-surface">
            <span className="size-1.5 rounded-full bg-g-ink" />
          </span>
        ))}
      </span>
    </span>
  );
}

/** "My employer will see I'm on this": where a work email leads. One code to your own inbox; the line to your employer is cut. */
export function EmailArt() {
  return (
    <span className="block w-[150px]">
      <span className="flex h-7 items-center gap-1 rounded-g-control border border-g-control-edge bg-g-surface px-2">
        <span className="block h-1.5 w-6 rounded-full bg-g-soft-edge" />
        <span className="text-g-meta text-g-ink-3">@</span>
        <span className="block h-1.5 w-10 rounded-full bg-g-soft-edge" />
      </span>
      <span className="ml-3 block border-l border-g-ink">
        <span className="flex items-center gap-1.5 pt-2.5">
          <span className="h-px w-3 bg-g-ink" />
          <Mail className="size-4 text-g-ink" strokeWidth={1.75} />
          <span className="ml-1 flex gap-0.5">
            {[0, 1, 2, 3].map((index) => (
              <span key={index} className="size-1.5 rounded-full bg-g-ink" />
            ))}
          </span>
        </span>
      </span>
      <span className="ml-3 block border-l border-dashed border-g-control-edge">
        <span className="flex items-center gap-1.5 pt-2.5">
          <Dash className="w-3 min-w-0" />
          <X className="size-3.5 text-g-ink" strokeWidth={2} />
          <Building2 className="size-4 text-g-ink-3" strokeWidth={1.75} />
        </span>
      </span>
    </span>
  );
}

/** "It's my name": the order things happen in. You read the role, then the note, and only then decide. */
export function ReadArt() {
  return (
    <span className="grid w-[150px] gap-2.5">
      <span className="flex items-center gap-2.5">
        <Num>1</Num>
        <span className="block h-2 w-16 rounded-full bg-g-ink-2" />
      </span>
      <span className="flex items-center gap-2.5">
        <Num>2</Num>
        <span className="grid flex-1 gap-1.5">
          <Bar className="w-full" />
          <Bar className="w-2/3" />
        </span>
      </span>
      <span className="flex items-center gap-2.5">
        <Num>3</Num>
        <span className="flex gap-1.5">
          <Keycap>{copy.story.accept}</Keycap>
          <Keycap>{copy.story.pass}</Keycap>
        </span>
      </span>
    </span>
  );
}
