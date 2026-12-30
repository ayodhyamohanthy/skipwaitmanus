// The live shell adapter for moved surfaces (D-048 phase 3): it owns the data
// GoalShell deliberately refuses to fetch — the account, the server's verified
// referrer verdict and the seeker's spendable credits — and renders nothing
// else. Unmoved surfaces keep AppShell until their own packet.
import { useLocation } from "wouter";
import { isReferrerSurfacePath, referDoorHref, referrerPageReturnTo, sharedPageReferrerReturnTo } from "@/lib/referrerSignIn";
import { signInRedirectTarget } from "@/lib/signInRedirect";
import { Suspense, type ReactNode } from "react";
import { lazyWithReload as lazy } from "@/lib/lazyWithReload";
import { DeferredMount } from "@/components/DeferredMount";
import { useAuth, useUser } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { GoalLanguageConsent } from "./GoalLanguageConsent";
import { GoalLanguagePicker } from "./GoalLanguagePicker";
import { GoalShell } from "./GoalShell";
import { initialsOf, signedInIdentityOf } from "./SignedInAs";
import { useShellClaimOfferSlots } from "./ShellClaimOffer";
import { SignedInWelcome } from "./SignedInWelcome";
import type { GoalNavId } from "./nav";

// PERF-phone-budget-2500 (issue 2239): the signed-in-only menu, welcome and passkey offer load on demand,
// so the public /explore graph does not preload them.
const AccountMenu = lazy(() => import("@/components/AccountMenu").then(module => ({ default: module.AccountMenu })));
const PasskeyAddOffer = lazy(() => import("./GoalPasskeySignIn").then(module => ({ default: module.PasskeyAddOffer })));
// PERF-phone-budget-2500-next: the referrer continuity nudge (and its API) is only for discovery entry, so it
// loads on demand instead of sitting in every page's route graph.
const ReferrerFindNudge = lazy(() => import("@/components/continuity/ReferrerFindNudge").then(module => ({ default: module.ReferrerFindNudge })));

export function GoalAppShell({ active, pageTitle, drawer, referrerSurface = active === "queue", children }: { active: GoalNavId; pageTitle: string; drawer?: ReactNode; referrerSurface?: boolean; children: ReactNode }) {
  const [path] = useLocation();
  // REFER-request-verify-return (D-1281): the shell's signed-out Sign in keeps a waiting request on
  // /referrer?request=<id> through the door and sign-in; other referrer surfaces keep the setup default.
  const referrerDoorHref = referDoorHref(referrerPageReturnTo(`${path}${typeof window === "undefined" ? "" : window.location.search}`));
  // D-057-referrer-continuity.find: the personal-login nudge belongs to Find/discovery entry
  // only (/explore, /explore/:slug and discovered company pages); /ask shares the find nav id
  // but is the composer, not discovery.
  const onFindEntry = active === "find" && (path === "/explore" || path.startsWith("/explore/") || path === "/companies" || path.startsWith("/companies/"));
  const onReferrerSurface = referrerSurface || isReferrerSurfacePath(path);
  // REFER-shared-pages-give-referral-return (D-2800000): the signed-out /conversation/:id gate renders this
  // shell with onReferrerSurface false, so its give-referral control keeps the conversation target its own
  // work-email link carries (D-716); every other shared page keeps GoalShell's bare /refer default (D-948).
  const sharedPageReturnTo = onReferrerSurface ? null : sharedPageReferrerReturnTo(`${path}${typeof window === "undefined" ? "" : window.location.search}`);
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  // EXPLORE-real-device-paint (D-1168, issue 4994): the verdict is not needed for the first paint, so the
  // shell starts its read after the first paint instead of competing with the page's first-paint assets.
  const access = useReferrerAccess({ defer: true });
  // D-057 (§0b.8c): a server-verified referrer whose session is code_required keeps
  // the referrer navigation; the surfaces themselves show the in-place step-up.
  const verifiedReferrer = access.status === "verified" || access.status === "code_required";
  // D-467: a two-role person still needs their allowance while acting as a seeker.
  // Conversation callers mark the referrer side explicitly, including inbox entry.
  // D-222 over D-467: the balance is read on every signed-in surface, so the seeker and referrer headers cannot
  // disagree about the same number. The pill decides how it renders, not whether it has a number to render.
  const credits = useCreditBalance(Boolean(isSignedIn));
  // EXT-flow-returnTo (23 Dec 2026): the signed-out control carries the page the person is on, so the
  // extension's "Sign in" on /ask comes back to /ask with the job link intact instead of dropping to /explore.
  const signInHref = typeof window === "undefined" ? "/sign-in" : signInRedirectTarget(window.location) ?? "/sign-in";
  const claimOfferSlots = useShellClaimOfferSlots({
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    getToken,
    onReferrerSurface,
  });
  return (
    <GoalShell
      active={active}
      verifiedReferrer={verifiedReferrer}
      pageTitle={pageTitle}
      credits={credits}
      referralCountLinked={!onReferrerSurface}
      currentPath={path}
      claimOfferSlot={claimOfferSlots.desktop}
      phoneClaimOfferSlot={claimOfferSlots.mobile}
      // P0-goal-shell-sign-out (D-019, D-412 (6)): the avatar opens the same account menu AppShell renders, so a
      // signed-in person can reach Settings and Sign out from every goal-shell page. Signed out there is no avatar.
      // D-493: name (or email local part) and server-verdict role line beside the desktop sidebar avatar.
      account={{
        initials: isSignedIn && isLoaded ? initialsOf(user) : "",
        // B8 (D-490): a signed-out visitor gets a Sign in control (never a dead-end avatar); referrer surfaces keep work-email sign-in.
        menu: isSignedIn && isLoaded ? <DeferredMount ms={1500}><AccountMenu /></DeferredMount> : isLoaded ? <a href={onReferrerSurface ? referrerDoorHref : signInHref} className="inline-flex min-h-11 items-center text-g-small font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Sign in</a> : undefined,
        identity: isSignedIn && isLoaded ? signedInIdentityOf(user, access) : null,
      }}
      welcome={isSignedIn && isLoaded ? <SignedInWelcome access={access} currentPath={path} /> : null}
      languagePicker={isLoaded && !isSignedIn ? <GoalLanguagePicker variant="bar" className="max-w-28" /> : null}
      alertsHref="/alerts"
      // REFER-goalappshell-give-referral-return (D-1378): on a referrer surface the shell's Refer / Give a
      // referral control opens the same door with the same safe return target as the header Sign in,
      // the same pass AppShell makes (D-1340); non-referrer surfaces keep GoalShell's /refer default (D-948),
      // except the shared /inbox and /conversation/<n> pages (REFER-shared-pages-give-referral-return, D-2800000).
      giveReferralHref={onReferrerSurface ? referrerDoorHref : sharedPageReturnTo === null ? undefined : referDoorHref(sharedPageReturnTo)}
      // SHELL-one-list (owner, 21 Dec 2026): the sidebar is one component with one list. This adapter used
      // to pass fewer slots than AppShell, so /ask and /explore were missing "My radar" while /inbox had it.
      // Both wrappers now pass the same slots; which item a person sees stays a role or permission decision
      // inside the shell, never a consequence of which wrapper the page happens to use.
      //
      // The bottom bar is deliberately NOT hidden on /conversation here: AppShell hides it there, but this
      // shell draws the opened request's conversation with its own back link and the bar still on screen,
      // which is what e2e/mobile-app-shell-release.e2e.ts pins at 390x664 and 320x568 (seeker and referrer).
      radarHref={isLoaded && isSignedIn ? "/radar" : null}
      drawer={drawer}
    >
      <GoalLanguageConsent />
      {onFindEntry ? <Suspense fallback={null}><ReferrerFindNudge /></Suspense> : null}
      {/* D-437 (3): once per device, a signed-in seeker with no passkey is offered one, whatever way they signed in. */}
      {isLoaded && isSignedIn && access.status === "unverified" ? <Suspense fallback={null}><PasskeyAddOffer seeker /></Suspense> : null}
      {children}
    </GoalShell>
  );
}
