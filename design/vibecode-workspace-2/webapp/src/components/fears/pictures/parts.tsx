import { ArrowDown, ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A white tile on the dotted ground: one drawn thing. */
export function Tile({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-g-tile border border-g-hairline bg-g-surface", className)}>{children}</div>;
}

/** "Then": points right on a wide screen and down on a phone, where the picture stacks. */
export function Then({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("shrink-0 text-g-control-edge", className)}>
      <ArrowDown className="size-4 gdesk:hidden" />
      <ArrowRight className="hidden size-4 gdesk:block" />
    </span>
  );
}

/** Drawn lines of text that are not there to be read. Each entry is a Tailwind width class. */
export function Lines({ widths, className }: { widths: readonly string[]; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("space-y-2", className)}>
      {widths.map((width, index) => (
        <span key={index} className={cn("sw-line", width)} />
      ))}
    </div>
  );
}
