import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The frame a fear's drawing sits in: the same quiet hairline frame as the
 * steps on the black band, on white. The drawing is decoration for the words
 * under it, so the frame hides it from screen readers.
 */
export function FearFrame({ open = false, lead = false, children }: { open?: boolean; lead?: boolean; children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "grid place-items-center overflow-hidden rounded-g-popover border bg-g-surface transition-colors duration-g-hover ease-g-out",
        lead ? "h-36 xl:h-44" : "h-28 gdesk:h-36 xl:h-44",
        open ? "border-g-ink" : "border-g-hairline group-hover:border-g-control-edge",
      )}
    >
      <div className={cn("sw-art", lead ? "sw-art-lead" : null)}>{children}</div>
    </div>
  );
}
