import { Link } from "react-router-dom";

import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { Button } from "@/components/ui/button";
import { useScrolled } from "@/hooks/useScrolled";
import { copy } from "@/lib/copy";
import { otherSide, SIDE_PATH, type Side } from "@/lib/sides";
import { skipwaitLinks } from "@/lib/skipwait";
import { cn } from "@/lib/utils";

const linkClass = "inline-flex min-h-11 items-center text-g-label text-g-ink-2 transition-colors duration-g-hover ease-g-out hover:text-g-ink";

/**
 * One line: the mark, the two parts of the page worth jumping to, the way to
 * the other side, and Sign in. It stays put, with a hairline under it once the
 * page has moved.
 */
export function LandingHeader({ side }: { side: Side }) {
  const scrolled = useScrolled();
  const other = otherSide(side);

  return (
    <header className={cn("sticky top-0 z-40 border-b bg-g-canvas transition-colors duration-g-menu ease-g-out", scrolled ? "border-g-hairline" : "border-transparent")}>
      <div className="sw-width flex h-16 items-center justify-between gap-4 gdesk:h-[72px]">
        <Link to="/" aria-label={copy.brand.homeLabel} className="flex min-h-11 min-w-0 items-center rounded-g-keycap">
          <GoalBrandMark />
        </Link>

        <div className="flex items-center gap-5 gdesk:gap-7">
          <nav aria-label={copy.nav.label} className="hidden items-center gap-7 glap:flex">
            <a href="#fears" className={linkClass}>
              {copy.nav.fears}
            </a>
            <a href="#rules" className={linkClass}>
              {copy.nav.rules}
            </a>
          </nav>
          <Link to={SIDE_PATH[other]} className={cn(linkClass, "hidden gdesk:inline-flex")} data-testid="header-other-side">
            {other === "referrer" ? copy.nav.giveReferral : copy.nav.getReferred}
          </Link>
          <Button asChild variant="outline" className="border-g-soft-edge px-4">
            <a href={skipwaitLinks.signIn} target="_blank" rel="noopener">
              {copy.nav.signIn}
              <span className="sr-only">{copy.nav.newTab}</span>
            </a>
          </Button>
        </div>
      </div>
    </header>
  );
}
