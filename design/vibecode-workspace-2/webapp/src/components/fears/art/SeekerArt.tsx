import { BadgeCheck, Check, Eye, EyeOff, FileText, Hourglass, Lock, Mail, Users, X, type LucideIcon } from "lucide-react";
import { copy } from "@/lib/copy";
import { cn } from "@/lib/utils";
import { Bar, Coin, Flow, Keycap, Tile, Who } from "./parts";

/**
 * "I'll pay and get ignored": when a request uses a referral. Nothing while it
 * waits (0, a hollow dot); one when a verified employee can see it; and still
 * one whether the answer is a yes or a pass.
 */
export function ChargeArt() {
  const stops: ReadonlyArray<{ icons: readonly LucideIcon[]; used: 0 | 1 }> = [
    { icons: [Hourglass], used: 0 },
    { icons: [Eye], used: 1 },
    { icons: [Check, X], used: 1 },
  ];
  return (
    <span className="relative grid w-[168px] grid-cols-3">
      <span className="absolute left-7 right-7 top-[29px] h-px bg-g-ink" />
      {stops.map((stop, index) => (
        <span key={index} className="flex flex-col items-center gap-2">
          <span className="flex h-4 items-center gap-0.5 text-g-ink-2">
            {stop.icons.map((Icon, at) => (
              <Icon key={at} className="size-4" strokeWidth={1.75} />
            ))}
          </span>
          <span className={cn("relative size-3 rounded-full border border-g-ink", stop.used ? "bg-g-ink" : "bg-g-surface")} />
          <span className="font-g-mono text-g-mono text-g-ink">{stop.used}</span>
        </span>
      ))}
    </span>
  );
}

/** "Nobody real is there": a work email, one code sent to it, and only then the verified mark. */
export function VerifyArt() {
  return (
    <span className="flex items-center gap-1.5">
      <Tile className="size-8">
        <Mail className="size-4 text-g-ink-2" strokeWidth={1.75} />
      </Tile>
      <span className="h-px w-2.5 bg-g-control-edge" />
      <span className="flex gap-0.5">
        {[0, 1, 2, 3].map((index) => (
          <span key={index} className="grid size-[13px] place-items-center rounded-[3px] border border-g-control-edge bg-g-surface">
            <span className="size-1 rounded-full bg-g-ink" />
          </span>
        ))}
      </span>
      <span className="h-px w-2.5 bg-g-control-edge" />
      <BadgeCheck className="size-7 shrink-0 text-g-trust" strokeWidth={1.5} />
    </span>
  );
}

/** "My resume will get passed around": the page, with the name struck out and a lock on it. */
export function ResumeArt() {
  return (
    <span className="relative mb-2 mr-3 block">
      <span className="grid h-[84px] w-[66px] content-start gap-1.5 rounded-g-tile border border-g-soft-edge bg-g-surface p-2.5">
        <span className="mb-1 block h-2 w-8 rounded-sm bg-g-ink" />
        <Bar className="w-full" />
        <Bar className="w-4/5" />
        <Bar className="w-full" />
        <Bar className="w-3/5" />
        <Bar className="w-4/5" />
      </span>
      <span className="absolute -bottom-2 -right-3 grid size-7 place-items-center rounded-full border border-g-ink bg-g-surface">
        <Lock className="size-3.5 text-g-ink" strokeWidth={1.75} />
      </span>
    </span>
  );
}

/** "Everyone will see I'm looking": everyone else sees nothing; inside the line, only a verified employee there. */
export function PublicArt() {
  return (
    <span className="relative block w-[160px] rounded-g-popover border border-dashed border-g-control-edge px-2.5 pb-2.5 pt-7">
      <span className="absolute left-2.5 top-2 flex items-center gap-1 text-g-ink-3">
        <Users className="size-3.5" strokeWidth={1.75} />
        <EyeOff className="size-3.5" strokeWidth={1.75} />
      </span>
      <span className="flex items-center gap-2 rounded-g-tile border border-g-ink bg-g-surface px-2 py-2">
        <Who verified className="size-7" />
        <span className="grid flex-1 gap-1.5">
          <Bar className="w-full" />
          <Bar className="w-2/3" />
        </span>
      </span>
    </span>
  );
}

/** "Another site promising me a job": what a referral is, over what it is not. */
export function PromiseArt() {
  return (
    <span className="grid justify-items-center gap-0.5">
      <span className="text-g-body font-semibold text-g-ink">{copy.fears.art.introduction}</span>
      <span className="text-g-body font-semibold text-g-ink-3 line-through decoration-g-ink">{copy.fears.art.promise}</span>
    </span>
  );
}

/** "What's the catch?": you pay for the request, never for a yes. */
export function CatchArt() {
  return (
    <span className="grid w-[150px] gap-2.5">
      <span className="flex items-center gap-1.5">
        <Coin />
        <Flow />
        <Tile strong className="size-8">
          <FileText className="size-4 text-g-ink" strokeWidth={1.75} />
        </Tile>
      </span>
      <span className="flex items-center gap-1.5">
        <Coin quiet />
        <Flow kind="never" />
        <Keycap>{copy.story.accept}</Keycap>
      </span>
    </span>
  );
}
