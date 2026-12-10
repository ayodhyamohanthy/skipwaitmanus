import type { MouseEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import { BetaTag, GoalBrandMark } from "@/components/goal";
import { useDismissibleDetails } from "@/hooks/useDismissibleDetails";
import { copy } from "@/lib/copy";
import { skipwaitLinks } from "@/lib/skipwait";

/**
 * The landing header (the Dec 7 concept): wordmark with the plain BETA tag,
 * "How it goes / Fair rules / Give a referral", and the outlined Sign in.
 *
 * On the landing the two section links are plain anchors, so the browser does
 * the scrolling, moves the reading position and records one Back step. From
 * another page they go to the landing, which scrolls to the section itself.
 */
type NavItem = { label: string } & ({ section: string } | { external: string });

const NAV: readonly NavItem[] = [
  { label: copy.nav.howItGoes, section: "how-it-goes" },
  { label: copy.nav.fairRules, section: "fair-rules" },
  { label: copy.nav.giveReferral, external: skipwaitLinks.referrerSignIn },
];

const DESKTOP_LINK = "inline-flex min-h-11 items-center rounded-g-keycap text-g-label font-normal text-g-ink underline-offset-4 hover:underline";
const MENU_LINK = "flex min-h-11 items-center rounded-g-control px-3 text-g-label font-normal text-g-ink hover:bg-g-surface-hover";

function NavLink({ item, onLanding, className, onClick }: { item: NavItem; onLanding: boolean; className: string; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void }): ReactNode {
  if ("external" in item) {
    return (
      <a href={item.external} target="_blank" rel="noopener" className={className} onClick={onClick}>
        {item.label}
        <span className="sr-only">{copy.nav.newTab}</span>
      </a>
    );
  }
  if (onLanding) {
    return (
      <a href={`#${item.section}`} className={className} onClick={onClick}>
        {item.label}
      </a>
    );
  }
  return (
    <Link to={{ pathname: "/", hash: `#${item.section}` }} className={className} onClick={onClick}>
      {item.label}
    </Link>
  );
}

export function LandingHeader({ onLanding = true }: { onLanding?: boolean }) {
  const menuRef = useDismissibleDetails();
  const closeMenu = (event: MouseEvent<HTMLAnchorElement>) => {
    const menu = event.currentTarget.closest("details");
    if (menu) menu.open = false;
  };

  return (
    <header className="sw-width flex min-h-16 items-center justify-between gap-4 border-b border-g-hairline gdesk:min-h-20 glap:min-h-24">
      <Link to="/" aria-label={copy.brand.homeLabel} className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-g-keycap gdesk:gap-4">
        <GoalBrandMark />
        <BetaTag />
      </Link>

      <div className="flex shrink-0 items-center gap-1 gdesk:gap-6">
        <nav aria-label="Main navigation" className="hidden items-center gap-8 glap:flex xl:gap-10">
          {NAV.map((item) => (
            <NavLink key={item.label} item={item} onLanding={onLanding} className={DESKTOP_LINK} />
          ))}
        </nav>

        {/* A plain <details> menu: it opens without any script. */}
        <details ref={menuRef} className="relative glap:hidden">
          <summary className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-g-control px-2 text-g-meta text-g-ink hover:bg-g-surface-hover [&::-webkit-details-marker]:hidden">
            {copy.nav.menu}
          </summary>
          <nav
            aria-label="Mobile navigation"
            className="absolute right-0 top-12 z-20 w-52 animate-g-fade-in rounded-g-tile border border-g-hairline bg-g-surface p-2 shadow-g-popover"
          >
            {NAV.map((item) => (
              <NavLink key={item.label} item={item} onLanding={onLanding} className={MENU_LINK} onClick={closeMenu} />
            ))}
          </nav>
        </details>

        <a
          href={skipwaitLinks.signIn}
          target="_blank"
          rel="noopener"
          className="inline-flex min-h-11 items-center justify-center rounded-g-control border border-g-soft-edge px-3 text-g-label font-normal text-g-ink transition-colors duration-g-hover ease-g-out hover:border-g-control-edge gdesk:min-w-28 gdesk:px-4"
        >
          {copy.nav.signIn}
          <span className="sr-only">{copy.nav.newTab}</span>
        </a>
      </div>
    </header>
  );
}
