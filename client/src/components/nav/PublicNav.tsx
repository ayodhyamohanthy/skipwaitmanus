// SCORECARD-nav-shell (owner, 21 Dec 2026: "Fix everything until everything is 10/10", 19 Dec persona
// scorecard §5.1-5.2): one navigation for every public page. Before this, the site carried three
// shells - the app shell (Find / My referrals / Inbox), a marketing header, and a logo-plus-Sign-in
// header on /how-it-works - and Pricing and Plans were reachable only from the footer. Every public
// frame now renders this header: the same brand, the same links, one Sign in, and Pricing and Plans
// visible on a phone as well as a desktop.
//
// Fetch-free by construction: plain anchors, no useAuth, no useQuery, no router state, so a
// prerendered reading page can never start a session or an API call from its chrome.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { BRAND_LOCKUP_SRC } from "@/lib/brandAssets";

export type PublicNavLink = {
  href: string;
  label: string;
  /**
   * In the phone's inline row. Only Pricing and Plans are: the scorecard's High item is that a phone
   * could not reach the price, and two short labels fit at 320px where four wrapped the header onto a
   * second row. Everything else stays one tap away in the Menu disclosure.
   */
  phoneRow?: boolean;
};

/** The one public link set. Order is the reading order: what this is, then what it costs, then the door. */
export const PUBLIC_NAV_LINKS: readonly PublicNavLink[] = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/explore", label: "Explore companies" },
  { href: "/jobs", label: "Jobs" },
  { href: "/pricing", label: "Pricing", phoneRow: true },
  { href: "/plans", label: "Plans", phoneRow: true },
  { href: "/for-companies", label: "For companies" },
];

/**
 * The public link row. `current` marks the page the person is on; `links` narrows the set where a
 * frame owns a door of its own (the discovery pages keep their Roles and Openings doors beside it).
 * Every link is a 44px target on a phone (the scorecard's Medium tap-target item) and a plain
 * inline link from 641px, so the desktop header stays the height it was.
 */
export function PublicNavLinks({
  current,
  links = PUBLIC_NAV_LINKS,
  className,
}: {
  current?: string;
  links?: readonly PublicNavLink[];
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-0 text-g-meta text-g-ink-2 max-gdesk:gap-2 gdesk:gap-x-4", className)}>
      {links.map(item => {
        const active = item.href === current;
        return (
          <a
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center whitespace-nowrap transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink gdesk:min-h-0",
              active ? "font-semibold text-g-ink underline decoration-g-ink underline-offset-[6px]" : null,
              item.phoneRow ? "max-gdesk:min-w-11 max-gdesk:justify-center" : "max-gdesk:hidden",
            )}
          >
            {item.label}
          </a>
        );
      })}
    </div>
  );
}

/**
 * The one public header. `width` follows the page it sits on ("reading" is the policy/guide column,
 * "wide" the landing and discovery width). `account` replaces the Sign in link on the discovery
 * pages, which own the person's account control there; pass it only where that control is the only
 * one on the page.
 */
export function PublicHeader({
  current,
  width = "wide",
  signInHref = "/sign-in",
  hideSignIn = false,
  account,
  links,
  className,
  lang,
}: {
  current?: string;
  width?: "reading" | "wide";
  signInHref?: string;
  /** Opt in to omitting the default Sign in link (for example /refer after a No answer, D-1131). */
  hideSignIn?: boolean;
  account?: ReactNode;
  links?: readonly PublicNavLink[];
  className?: string;
  /** Set when the page body is in another language and the chrome is English. */
  lang?: string;
}) {
  // The prop is optional and the link row falls back to the full public set, so the header's own use of it
  // has to fall back the same way. Without this, a caller that passes no links crashed the prerender at the
  // phone Menu's filter (run 50721724360, all four e2e shards dead at the webServer wait).
  const navLinks = links ?? PUBLIC_NAV_LINKS;
  return (
    <header lang={lang} className={cn("border-b border-g-hairline bg-g-surface max-gdesk:[&_a:focus-visible]:outline-offset-1!", className)}>
      {/* Below 360px, 4px gutters fit the focus rings and smaller Sign in text keeps 8px between 44px targets. */}
      <div className={cn("mx-auto flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-1.5 max-gdesk:gap-2 max-[22.5rem]:px-1", width === "reading" ? "max-w-3xl" : "max-w-[1120px] gdesk:px-8")}>
        <a href="/" aria-label="skipwait.me home" className="inline-flex min-h-11 shrink-0 items-center gdesk:min-h-0">
          <img src={BRAND_LOCKUP_SRC} alt="skipwait.me" className="h-4 w-auto gdesk:h-5" />
        </a>
        <nav aria-label="Site" className="flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-0 max-gdesk:gap-2">
          <PublicNavLinks current={current} links={links} />
          {/* A phone keeps Pricing and Plans in the row and the rest one tap away, so the header stays one
              row at 320px instead of wrapping to two (SCORECARD-nav-shell, 21 Dec 2026). */}
          <details className="group relative gdesk:hidden">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-g-meta text-g-ink-2 max-gdesk:min-w-11 max-gdesk:justify-center focus-visible:outline-3 focus-visible:outline-g-ink focus-visible:outline-offset-1">Menu</summary>
            {/* SCORECARD-phone-menu (owner, 21 Dec 2026): the disclosure used to float over the page with nothing
                behind it, so the page's own text showed between the items and the list had no edge. It now has a
                scrim over the page that closes it on a tap, and the panel has its own width, background and a
                bounded height that scrolls instead of running off the fold. */}
            <div
              aria-hidden="true"
              onClick={event => { const details = event.currentTarget.closest("details"); if (details) details.open = false; }}
              className="fixed inset-0 z-20 hidden bg-g-scrim group-open:block"
            />
            {/* SCORECARD-phone-menu-360 (owner, 21 Dec 2026): anchored to the trigger it hung off the left edge on a
                narrow phone, so the panel's own rows were cut ("...nies"). It is now anchored to the viewport with a
                real inset on both sides, which holds at any width including 320. */}
            <div className="fixed inset-x-4 top-14 z-30 mt-1 max-h-[70vh] overflow-y-auto overscroll-contain rounded-g-control border border-g-hairline bg-g-surface p-1 shadow-g-popover">
              {navLinks.filter(item => !item.phoneRow).map(item => (
                <a key={item.href} href={item.href} aria-current={item.href === current ? "page" : undefined} className="flex min-h-11 items-center rounded-g-control px-3 text-g-small text-g-ink hover:bg-g-surface-hover">
                  {item.label}
                </a>
              ))}
            </div>
          </details>
          {account ?? (hideSignIn ? null : (
            <a
              href={signInHref}
              className="inline-flex min-h-11 items-center whitespace-nowrap font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink max-gdesk:min-w-11 max-gdesk:justify-center max-[22.5rem]:text-g-meta gdesk:min-h-0"
            >
              Sign in
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
