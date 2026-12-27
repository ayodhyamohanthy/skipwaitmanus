// The goal frame for the two public discovery pages (/wall, /jobs), which sit
// outside the app routes. It fetches nothing itself.
// SHELL-by-state (owner ruling, 27 Dec 2026): the frame follows sign-in state, not the window width, and
// the header carries the one public link set - Roles and Openings no longer replace Jobs here, because a
// header that differs by page is the inconsistency this row exists to remove.
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { QuietBoundary } from "@/components/app-states/QuietBoundary";
import { StateShell } from "@/components/nav/StateShell";
import { lazyWithReload } from "@/lib/lazyWithReload";

const ReferrerFindNudge = lazyWithReload(() => import("@/components/continuity/ReferrerFindNudge").then(module => ({ default: module.ReferrerFindNudge })));

export function DiscoveryFrame({ screen, page, current, account, children }: { screen: string; page: string; current: "/jobs" | "/wall"; account?: ReactNode; children: ReactNode }) {
  // SHELL-by-state (owner ruling, 27 Dec 2026): the frame follows sign-in state, not the window width.
  // Signed out, /jobs draws the one public header at 390 and at 1280 alike (it used to be the public
  // header on a desktop and the phone app frame at 390, which is the width flip the scorecard measured).
  // Signed in, it draws the app frame at both widths, so a phone keeps its tab bar. This supersedes the
  // MOBILE-app-shell rule (D-435/D-459) for this page only.
  // Don't fetch the nudge for visitors. Once mounted, it must see sign-out to clear the prior account's dismissal and cache.
  const { isLoaded, isSignedIn } = useAuth();
  const [loadNudge, setLoadNudge] = useState(isLoaded && isSignedIn);
  useEffect(() => {
    if (isLoaded && isSignedIn) setLoadNudge(true);
  }, [isLoaded, isSignedIn]);
  const nudge = loadNudge ? (
    <QuietBoundary name="referrer-find-nudge">
      <Suspense fallback={null}><ReferrerFindNudge /></Suspense>
    </QuietBoundary>
  ) : null;
  return (
    <StateShell current={current} active="find" pageTitle="Roles" account={account}>
      <div data-skipwait-screen={screen} data-goal-page={page} className="mx-auto w-full max-w-5xl px-4 pb-12 pt-6 font-g-sans text-g-body text-g-ink gdesk:px-5 gdesk:pt-8">
        {/* MAIN-ruling (27 Dec 2026): Roles and Openings are two views of one thing, so they are a local
            switcher on the content rather than two extra links in the global header. Taking them out of the
            header must never take the route out of navigation: /wall stays one tap from /jobs here, in both
            frames and at both widths. */}
        <nav aria-label="Discover" className="mb-4 inline-flex items-center gap-1 rounded-g-control border border-g-hairline bg-g-surface p-1 text-g-meta">
          <a
            href="/jobs"
            aria-current={current === "/jobs" ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-g-control px-3 text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink aria-[current=page]:bg-g-ink aria-[current=page]:text-g-surface gdesk:min-h-9"
          >
            Roles
          </a>
          <a
            href="/wall"
            aria-current={current === "/wall" ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-g-control px-3 text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:text-g-ink aria-[current=page]:bg-g-ink aria-[current=page]:text-g-surface gdesk:min-h-9"
          >
            Openings
          </a>
        </nav>
        {/* D-057-referrer-continuity.find: mounted once here, in both frames. */}
        {nudge}
        {children}
      </div>
    </StateShell>
  );
}
