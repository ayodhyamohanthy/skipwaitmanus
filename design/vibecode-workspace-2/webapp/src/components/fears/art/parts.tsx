import { ArrowRight, BadgeCheck, CircleDollarSign, UserRound, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// The small pieces every fear's drawing is made of, in the landing's own hand:
// hairline bars for words that are not there to be read, a person in a circle,
// ink for "you", trust blue only on the verified mark. Each drawing is made at
// one size (about 168 by 100) and scaled to its frame by `.sw-art`.

/** A line of text that is not there to be read. */
export function Bar({ className }: { className?: string }) {
  return <span className={cn("block h-1.5 rounded-full bg-g-hairline", className)} />;
}

/**
 * A person. `you` is drawn in ink; anyone else is quieter. `verified` adds the
 * verified mark, the one place trust blue appears.
 */
export function Who({ you = false, verified = false, className }: { you?: boolean; verified?: boolean; className?: string }) {
  return (
    <span className={cn("relative grid size-9 shrink-0 place-items-center rounded-full border bg-g-surface", you ? "border-g-ink" : "border-g-soft-edge", className)}>
      <UserRound className={cn("size-4", you ? "text-g-ink" : "text-g-ink-3")} strokeWidth={1.75} />
      {verified ? <BadgeCheck className="absolute -bottom-1 -right-1.5 size-4 fill-g-surface text-g-trust" strokeWidth={1.75} /> : null}
    </span>
  );
}

/** SkipWait itself: its own mark, in a tile. */
export function Brand() {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-g-tile border border-g-soft-edge bg-g-surface">
      <img src="/brand/icon.svg" alt="" className="w-5" />
    </span>
  );
}

/** A small white tile that holds one glyph. */
export function Tile({ strong = false, className, children }: { strong?: boolean; className?: string; children: ReactNode }) {
  return <span className={cn("grid size-9 shrink-0 place-items-center rounded-g-tile border bg-g-surface", strong ? "border-g-ink" : "border-g-soft-edge", className)}>{children}</span>;
}

/** Money. Struck through where none moves. */
export function Coin({ struck = false, quiet = false }: { struck?: boolean; quiet?: boolean }) {
  return (
    <span className={cn("relative grid size-7 shrink-0 place-items-center", struck || quiet ? "text-g-ink-3" : "text-g-ink")}>
      <CircleDollarSign className="size-6" strokeWidth={1.5} />
      {struck ? <span className="absolute h-0.5 w-8 -rotate-45 rounded-full bg-g-ink ring-2 ring-g-surface" /> : null}
    </span>
  );
}

/** A dashed join: these two are connected, and nothing passes. */
export function Dash({ className }: { className?: string }) {
  return <span className={cn("h-0 min-w-3 border-t border-dashed border-g-control-edge", className)} />;
}

/**
 * How something moves from left to right. "goes": it does. "never": it does
 * not, and the line is cut. "apart": it may, and it is somebody else's business.
 */
export function Flow({ kind = "goes", className }: { kind?: "goes" | "never" | "apart"; className?: string }) {
  if (kind === "never") {
    return (
      <span className={cn("flex min-w-8 flex-1 items-center gap-0.5", className)}>
        <Dash className="flex-1" />
        <X className="size-3.5 shrink-0 text-g-ink" strokeWidth={2} />
        <Dash className="flex-1" />
      </span>
    );
  }
  return (
    <span className={cn("flex min-w-8 flex-1 items-center", kind === "apart" ? "text-g-control-edge" : "text-g-ink", className)}>
      <span className={cn("flex-1", kind === "apart" ? "h-0 border-t border-dashed border-current" : "h-px bg-current")} />
      <ArrowRight className="-ml-1.5 size-3.5 shrink-0" strokeWidth={1.75} />
    </span>
  );
}

/** A choice, drawn as the key it is pressed with. */
export function Keycap({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("rounded-g-keycap border border-g-ink bg-g-surface px-2 py-0.5 text-g-meta text-g-ink", className)}>{children}</span>;
}

/** A step number or a count. Numerals are set in the mono face. */
export function Num({ children }: { children: ReactNode }) {
  return <span className="font-g-mono text-g-mono text-g-ink-3">{children}</span>;
}
