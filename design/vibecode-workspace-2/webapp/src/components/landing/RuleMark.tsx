import { BadgeCheck, Building2, CircleDollarSign, CircleSlash, DoorOpen, EyeOff, Hourglass, PenLine, Split, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  private: EyeOff,
  wait: Hourglass,
  noPromise: CircleSlash,
  decide: Split,
  process: Building2,
  truth: PenLine,
  pass: DoorOpen,
};

/** The small drawing that stands for a fair rule. Each rule has its own. */
export function RuleMark({ id, className }: { id: string; className?: string }) {
  // The verified mark is the one place trust blue appears.
  if (id === "verified") return <BadgeCheck aria-hidden="true" strokeWidth={1.5} className={cn("size-6 text-g-trust", className)} />;

  // Nobody is paid: a coin, struck through.
  if (id === "unpaid") {
    return (
      <span aria-hidden="true" className={cn("relative inline-flex text-g-ink", className)}>
        <CircleDollarSign strokeWidth={1.5} className="size-6" />
        <span className="absolute left-1/2 top-1/2 h-[1.5px] w-8 -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-g-ink ring-1 ring-g-surface" />
      </span>
    );
  }

  const Icon = ICONS[id] ?? CircleSlash;
  return <Icon aria-hidden="true" strokeWidth={1.5} className={cn("size-6 text-g-ink", className)} />;
}
