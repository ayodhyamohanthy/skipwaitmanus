// SHELL-by-state: the app chrome and the signed-in slots, split so they can be siblings of the frame's one
// <main> instead of its parents. This file owns the data GoalShell deliberately refuses to fetch - the
// account, the server's verified referrer verdict and the seeker's spendable credits.
//
// The split is the whole point of the frame merge: these hooks need <AuthProvider> and a QueryClient, and
// they used to be called by a component that wrapped the page, so a sign-in swapped the component type at
// the page's position and React unmounted the page. Now the only thing that mounts and unmounts is chrome.
// The prerender renders no signed-in session and no app chrome, so none of these hooks run there.
import { isReferrerSurfacePath, referDoorHref, referrerPageReturnTo } from "@/lib/referrerSignIn";
import { signInRedirectTarget } from "@/lib/signInRedirect";
import { lazy, Suspense, type ReactNode } from "react";
import { DeferredMount } from "@/components/DeferredMount";
import { useAuth, useUser } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { GoalLanguageConsent } from "./GoalLanguageConsent";
import { GoalLanguagePicker } from "./GoalLanguagePicker";
import { GoalShellBottomBar, GoalShellChrome, GoalShellDrawer, useGoalShellModel, type GoalShellProps } from "./GoalShell";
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

export type GoalAppChromeProps = {
  active: GoalNavId;
  pageTitle: string;
  drawer?: ReactNode;
  referrerSurface?: boolean;
  /** The route the frame is drawing; read once by the frame so the chrome needs no router hook of its own. */
  path: string;
};

/** D-057-referrer-continuity.find: the personal-login nudge belongs to Find/discovery entry only. */
function isFindEntry(active: GoalNavId, path: string): boolean {
  return active === "find" && (path === "/explore" || path.startsWith("/explore/") || path === "/companies" || path.startsWith("/companies/"));
}

/**
 * The app frame's chrome: rail, top bar, drawer column and phone bar. Every hook here needs a signed-in
 * session's providers, so this component mounts only for the app frame - a signed-in reader, or a page
 * that is app-only and says so (GoalAppShell).
 */
export function GoalAppChrome({ active, pageTitle, drawer, referrerSurface = active === "queue", path }: GoalAppChromeProps) {
  // REFER-request-verify-return (D-1281): the shell's signed-out Sign in keeps a waiting request on
  // /referrer?request=<id> through the door and sign-in; other referrer surfaces keep the setup default.
  const referrerDoorHref = referDoorHref(referrerPageReturnTo(`${path}${typeof window === "undefined" ? "" : window.location.search}`));
  const onReferrerSurface = referrerSurface || isReferrerSurfacePath(path);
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
  const credits = useCreditBalance(Boolean(isSignedIn) && !onReferrerSurface);
  // EXT-flow-returnTo (23 Dec 2026): the signed-out control carries the page the person is on, so the
  // extension's "Sign in" on /ask comes back to /ask with the job link intact instead of dropping to /explore.
  const signInHref = typeof window === "undefined" ? "/sign-in" : signInRedirectTarget(window.location) ?? "/sign-in";
  const claimOfferSlots = useShellClaimOfferSlots({
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    getToken,
    onReferrerSurface,
  });
  const model = useGoalShellModel({
    active,
    verifiedReferrer,
    credits,
    referralCountLinked: !onReferrerSurface,
    currentPath: path,
  });
  const p: GoalShellProps = {
    active,
    verifiedReferrer,
    pageTitle,
    credits,
    referralCountLinked: !onReferrerSurface,
    currentPath: path,
    // P0-goal-shell-sign-out (D-019, D-412 (6)): the avatar opens the same account menu AppShell renders, so a
    // signed-in person can reach Settings and Sign out from every goal-shell page. Signed out there is no avatar.
    // D-493: name (or email local part) and server-verdict role line beside the desktop sidebar avatar.
    account: {
      initials: isSignedIn && isLoaded ? initialsOf(user) : "",
      // B8 (D-490): a signed-out visitor gets a Sign in control (never a dead-end avatar); referrer surfaces keep work-email sign-in.
      menu: isSignedIn && isLoaded ? <DeferredMount ms={1500}><AccountMenu /></DeferredMount> : isLoaded ? <a href={onReferrerSurface ? referrerDoorHref : signInHref} className="inline-flex min-h-11 items-center text-g-small font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Sign in</a> : undefined,
      identity: isSignedIn && isLoaded ? signedInIdentityOf(user, access) : null,
    },
    languagePicker: isLoaded && !isSignedIn ? <GoalLanguagePicker variant="bar" className="max-w-28" /> : null,
    alertsHref: "/alerts",
    // SHELL-one-list (owner, 21 Dec 2026): the sidebar is one component with one list. This adapter used
    // to pass fewer slots than AppShell, so /ask and /explore were missing "My radar" while /inbox had it.
    // Both wrappers now pass the same slots; which item a person sees stays a role or permission decision
    // inside the shell, never a consequence of which wrapper the page happens to use.
    radarHref: isLoaded && isSignedIn ? "/radar" : null,
    claimOfferSlot: claimOfferSlots.desktop,
    phoneClaimOfferSlot: claimOfferSlots.mobile,
    children: null,
  };
  return (
    <>
      <GoalShellChrome p={p} model={model} />
      <GoalShellDrawer drawer={drawer} />
      {/* The bottom bar is deliberately NOT hidden on /conversation here: AppShell hides it there, but this
          shell draws the opened request's conversation with its own back link and the bar still on screen,
          which is what e2e/mobile-app-shell-release.e2e.ts pins at 390x664 and 320x568 (seeker and referrer). */}
      <GoalShellBottomBar active={active} radarHref={p.radarHref} model={model} />
    </>
  );
}

/**
 * The signed-in slots that sit at the top of the content column: the welcome line, the language consent,
 * the Find nudge and the passkey offer. They are inside the frame's main because they are content, not
 * chrome, and they keep their position when the chrome changes around them.
 */
export function GoalAppExtras({ active, path }: { active: GoalNavId; path: string }) {
  const { isLoaded, isSignedIn } = useAuth();
  const access = useReferrerAccess({ defer: true });
  return (
    <>
      {isSignedIn && isLoaded ? <SignedInWelcome access={access} currentPath={path} /> : null}
      <GoalLanguageConsent />
      {isFindEntry(active, path) ? <Suspense fallback={null}><ReferrerFindNudge /></Suspense> : null}
      {/* D-437 (3): once per device, a signed-in seeker with no passkey is offered one, whatever way they signed in. */}
      {isLoaded && isSignedIn && access.status === "unverified" ? <Suspense fallback={null}><PasskeyAddOffer seeker /></Suspense> : null}
    </>
  );
}
