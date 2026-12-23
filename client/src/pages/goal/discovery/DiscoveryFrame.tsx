// The goal frame for the two public discovery pages (/wall, /jobs), which sit
// outside the app shell (App.tsx is not this row's file). The one public header
// (PublicHeader: brand, the site links, one account control), the two sibling
// doors, and the page body. It fetches nothing itself.
// SCORECARD-nav-shell (21 Dec 2026): on a phone /jobs joins the app shell, which
// already carries the account control, so the page's own slot is gone - it was
// the second "Sign in" the scorecard found on mobile /jobs.
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { QuietBoundary } from "@/components/app-states/QuietBoundary";
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { PUBLIC_NAV_LINKS, PublicHeader, type PublicNavLink } from "@/components/nav/PublicNav";
import { usePhoneAppShell } from "@/components/goal/mobileAppShell";
import { lazyWithReload } from "@/lib/lazyWithReload";

const ReferrerFindNudge = lazyWithReload(() =>
  import("@/components/continuity/ReferrerFindNudge").then(module => ({ default: module.ReferrerFindNudge })),
);

/**
 * SCORECARD-nav-shell: the discovery pages keep their own two doors beside the site links - Roles and
 * Openings - on a desktop as well as a phone. The site link set already carries Jobs at the same address,
 * so it is replaced here by the door name these pages use rather than shown twice.
 */
const DISCOVERY_LINKS: readonly PublicNavLink[] = [
  ...PUBLIC_NAV_LINKS.filter(link => link.href !== "/jobs"),
  { href: "/jobs", label: "Roles", phoneRow: true },
  { href: "/wall", label: "Openings", phoneRow: true },
];

export function DiscoveryFrame({ screen, page, current, account, children }: { screen: string; page: string; current: "/jobs" | "/wall"; account?: ReactNode; children: ReactNode }) {
  // MOBILE-app-shell (D-435 (1), on since D-459): on a phone /jobs joins the app shell and its tab bar (Find).
  const appShell = usePhoneAppShell() && current === "/jobs";
  // Refs #4987 (adapted from #4909): skip the visitor download, but keep the mounted nudge
  // through sign-out so it can clear the previous account's dismissal and cached state.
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
  if (appShell) {
    return (
      <GoalAppShell active="find" pageTitle="Roles">
        <div data-skipwait-screen={screen} data-goal-page={page} className="mx-auto w-full max-w-5xl px-4 pb-12 pt-4 font-g-sans text-g-body text-g-ink">
          <div className="mb-4 flex items-center gap-4">
            <nav aria-label="Discover" className="flex items-center gap-4 text-g-meta text-g-ink-2">
              <a href="/jobs" aria-current="page" className="inline-flex min-h-11 items-center text-g-ink underline decoration-g-ink underline-offset-[6px]">Roles</a>
              <a href="/wall" className="inline-flex min-h-11 items-center hover:text-g-ink">Openings</a>
            </nav>
          </div>
          {/* D-057-referrer-continuity.find: mounted once here; the phone /jobs GoalAppShell above is not a Find path. */}
          {nudge}
          {children}
        </div>
      </GoalAppShell>
    );
  }
  return (
    <div data-skipwait-screen={screen} data-goal-page={page} className="g-scope min-h-dvh bg-g-canvas font-g-sans text-g-body text-g-ink">
      <PublicHeader current={current} width="wide" account={account} links={DISCOVERY_LINKS} />
      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-5xl px-4 pb-12 pt-6 outline-none gdesk:px-5 gdesk:pt-8">{nudge}{children}</main>
    </div>
  );
}
