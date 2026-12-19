// The goal frame for the two public discovery pages (/wall, /jobs), which sit
// outside the app shell (App.tsx is not this row's file). Brand home link, the
// two sibling doors, an optional right-hand slot (the account menu or a sign-in
// on /jobs) and the page body. It fetches nothing itself.
import type { ReactNode } from "react";
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { usePhoneAppShell } from "@/components/goal/mobileAppShell";
import { ReferrerFindNudge } from "@/components/continuity/ReferrerFindNudge";

const DOORS = [
  { href: "/explore", label: "Explore companies" },
  { href: "/jobs", label: "Roles" },
  { href: "/wall", label: "Openings" },
] as const;

export function DiscoveryFrame({ screen, page, current, account, children }: { screen: string; page: string; current: "/jobs" | "/wall"; account?: ReactNode; children: ReactNode }) {
  // MOBILE-app-shell (D-435 (1), on since D-459): on a phone /jobs joins the app shell and its tab bar (Find).
  const appShell = usePhoneAppShell() && current === "/jobs";
  if (appShell) {
    return (
      <GoalAppShell active="find" pageTitle="Roles">
        <div data-skipwait-screen={screen} data-goal-page={page} className="mx-auto w-full max-w-5xl px-4 pb-12 pt-4 font-g-sans text-g-body text-g-ink">
          {/* The page's own account slot stays: signed out, it is the Sign in this screen would otherwise lose. */}
          <div className="mb-4 flex items-center gap-4">
            <nav aria-label="Discover" className="flex items-center gap-4 text-g-meta text-g-ink-2">
              <a href="/jobs" aria-current="page" className="inline-flex min-h-11 items-center text-g-ink underline decoration-g-ink underline-offset-[6px]">Roles</a>
              <a href="/wall" className="inline-flex min-h-11 items-center hover:text-g-ink">Openings</a>
            </nav>
            {account ? <span className="ml-auto flex min-h-11 items-center text-g-meta">{account}</span> : null}
          </div>
          {/* D-057-referrer-continuity.find: mounted once here; the phone /jobs GoalAppShell above is not a Find path. */}
          <ReferrerFindNudge />
          {children}
        </div>
      </GoalAppShell>
    );
  }
  return (
    <div data-skipwait-screen={screen} data-goal-page={page} className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <header className="border-b border-g-hairline bg-g-surface">
        <div className="mx-auto flex h-auto min-h-14 max-w-5xl items-center justify-between gap-2 px-4 gdesk:h-14 gdesk:gap-4 gdesk:px-5">
          <a href="/" aria-label="skipwait.me home" className="inline-flex shrink-0 items-center"><GoalBrandMark /></a>
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 gdesk:flex-nowrap gdesk:gap-4">
            <nav aria-label="Discover" className="flex min-w-0 items-center gap-2 text-g-meta text-g-ink-2 gdesk:gap-4">
            {DOORS.map(door => (
              <a key={door.href} href={door.href} aria-current={door.href === current ? "page" : undefined}
                className={door.href === current ? "text-g-ink underline decoration-g-ink underline-offset-[6px]" : door.href === "/explore" ? "max-gdesk:hidden hover:text-g-ink" : "hover:text-g-ink"}>
                {door.label}
              </a>
            ))}
            </nav>
            {account}
          </div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl px-4 pb-12 pt-6 outline-none gdesk:px-5 gdesk:pt-8"><ReferrerFindNudge />{children}</main>
    </div>
  );
}
