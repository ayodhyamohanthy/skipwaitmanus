import { Link2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A company as its initial in a tile. Away from the landing's globe a company
 * is never shown as a logo. With no company known, the tile holds a link glyph.
 */
export function CompanyTile({ initial, className }: { initial: string | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-testid="company-tile"
      className={cn("grid size-11 shrink-0 place-items-center rounded-g-tile border border-g-hairline bg-g-surface-sunken text-g-heading text-g-ink", className)}
    >
      {initial ?? <Link2 className="size-5 text-g-ink-2" strokeWidth={1.75} />}
    </span>
  );
}
