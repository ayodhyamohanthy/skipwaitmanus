import { Link } from "react-router-dom";

import { copy } from "@/lib/copy";
import { SIDE_PATH, type Side } from "@/lib/sides";
import { cn } from "@/lib/utils";

const SIDES: readonly Side[] = ["seeker", "referrer"];

/**
 * Who is reading: plain words, no control to decode. Each side is its own
 * address, so a link can open the page already on the right one.
 */
export function SideTabs({ side }: { side: Side }) {
  return (
    <nav aria-label={copy.sides.label} className="flex flex-wrap gap-x-6 gap-y-1">
      {SIDES.map((option) => {
        const current = option === side;
        return (
          <Link
            key={option}
            to={SIDE_PATH[option]}
            aria-current={current ? "page" : undefined}
            data-testid={`side-${option}`}
            className={cn(
              "inline-flex min-h-11 items-center border-b-2 text-g-label transition-colors duration-g-hover ease-g-out",
              current ? "border-g-ink text-g-ink" : "border-transparent text-g-ink-3 hover:text-g-ink",
            )}
          >
            {copy.sides[option]}
          </Link>
        );
      })}
    </nav>
  );
}
