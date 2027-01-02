// AppShell (D-048 phase 3, W0): the app frame moves onto the goal system.
// Every shell-wrapped route renders inside GoalShell (rail + top bar on
// desktop, top bar + bottom bar on phones) with the one navigation from
// goalNavFor (D-070/D-077): Find, My asks, Inbox, plus Referral queue when
// the server's verdict says verified referrer. The account menu is carried
// over unchanged (its restyle is a later wave); the person's referral count
// uses the live seeker summary on every signed-in route (D-222).
import { useAuth, useUser } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { GoalShell } from "@/components/goal/GoalShell";
import { signedInIdentityOf } from "@/components/goal/SignedInAs";
import { useGoalShellMeta } from "@/components/goal/useGoalShellMeta";
import { GoalLanguageConsent } from "@/components/goal/GoalLanguageConsent";
import { GoalLanguagePicker } from "@/components/goal/GoalLanguagePicker";
import { GoalButton } from "@/components/goal/GoalButton";
import { useShellClaimOfferSlots } from "@/components/goal/ShellClaimOffer";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { isReferrerSurfaceLocation, referDoorHref, referrerDoorReturnTo, sharedPageReferrerReturnTo } from "@/lib/referrerSignIn";
import { signInRedirectTarget } from "@/lib/signInRedirect";
import { useMemo, type ReactNode } from "react";
import { lazyWithReload as lazy } from "@/lib/lazyWithReload";
import { DeferredMount } from "@/components/DeferredMount";
import { SignedInWelcome } from "@/components/goal/SignedInWelcome";
import { Link, useLocation } from "wouter";

// PERF-phone-budget-2500-next: the account menu is not needed for the first paint; loading it on demand
// keeps its chunk out of the shell's static graph on a slow phone. The welcome line is tiny and sits above
// the page content, so it stays static and never pulls a late chunk (or shifts layout) after first paint.
const AccountMenu = lazy(() => import("./AccountMenu").then(module => ({ default: module.AccountMenu })));

// DESIGN.md:72 + BRIEF.md §149: no bottom bar on an opened request (conversation, and its
// /thread alias) or under sheets; sheets arrive with the W1 drawer and wire in there.
const HIDE_BOTTOM_BAR = /^\/(conversation|messages|thread)\b/;

function initialsFor(name: string | null | undefined, email: string | null | undefined): string {
  const source = (name ?? "").trim();
  if (source) {
    const parts = source.split(/\s+/);
    return (parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : "") || "·";
  }
  const handle = (email ?? "").split("@")[0] ?? "";
  return handle.slice(0, 2).toUpperCase() || "·";
}

export function AppShell({ children }: { children: ReactNode }) {
  const [path] = useLocation();
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const access = useReferrerAccess();
  // D-057 (§0b.8c): a server-verified referrer whose session is code_required keeps
  // the referrer navigation; the surfaces themselves show the in-place step-up.
  const verifiedReferrer = access.status === "verified" || access.status === "code_required";
  // Referrer surfaces show only the person's count, without plan/purchase linkage
  // (D-222). The D-055 no-pay/no-charge rule and D-057 session gate stay intact.
  // REFER-invite-mode-shell-entry (D-1391): /invite is a referrer surface only in its invite mode.
  const onReferrerSurface = isReferrerSurfaceLocation(path, typeof window === "undefined" ? "" : window.location.search);
  // REFER-request-verify-return (D-1281): /referrer renders in this shell, so a signed-out header Sign in on
  // /referrer?request=<id> carries the waiting request through the door and sign-in; any other referrer surface
  // keeps the /referrer-setup default (GoalAppShell.tsx does the same for the goal shell).
  // REFER-coverage-invite-header-return (D-1340): it also keeps a coverage invite's company and invite code.
  const referrerDoorHref = referDoorHref(referrerDoorReturnTo(`${path}${typeof window === "undefined" ? "" : window.location.search}`));
  // REFER-shared-pages-give-referral-return (D-2800000): on the shared /inbox and /conversation/<n> pages the
  // shell's Refer / Give a referral control keeps the page through the door, the same target the page's own
  // work-email link carries (D-716); seeker routes keep today's bare /refer (D-1340).
  const sharedPageReturnTo = onReferrerSurface ? null : sharedPageReferrerReturnTo(`${path}${typeof window === "undefined" ? "" : window.location.search}`);
  // SHELL-appshell-signin-return: on seeker routes the signed-out Sign in keeps the page the person is on,
  // the same rule GoalAppShell carries (signInRedirectTarget with the current location); referrer routes
  // keep the employer-policy door (REFER-request-verify-return owns their return target).
  const signInHref = typeof window === "undefined" ? "/sign-in" : signInRedirectTarget(window.location) ?? "/sign-in";
  const claimOfferSlots = useShellClaimOfferSlots({
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    getToken,
    onReferrerSurface,
  });

  // One person-owned balance query for the whole app; the existing hook owns
  // its fetch, error and retry. A failed load says so, never 0 (D-222).
  // PERF-phone-budget-2500-next: a referrer surface hides the credits pill (D-055), so it does not read it.
  // D-222 over D-467: the balance is read on every signed-in surface, so the seeker and referrer headers cannot
  // disagree about the same number. The pill decides how it renders, not whether it has a number to render.
  const credits = useCreditBalance(Boolean(isSignedIn));
  const { active, pageTitle } = useGoalShellMeta(path);

  const account = useMemo(() => {
    if (!isLoaded || !isSignedIn) {
      return {
        // BUG-8242: no placeholder Avatar before auth answers. Avatar renders an enabled button named "Account
        // menu" with no handler, so a slow auth.me let live QA click that dead control and miss the real menu.
        // GoalAppShell already passes no initials while loading; the shell shows no account control until it knows.
        initials: "",
        // AUTH-session-read-transient-503 (#7693): no Sign in until auth has answered, the rule GoalAppShell carries;
        // a session the API could not check (a retryable 503 the provider keeps retrying) is not "signed out".
        menu: isLoaded ? (
          <GoalButton asChild variant="ghost" size="sm">
            <Link href={onReferrerSurface ? referrerDoorHref : signInHref}>Sign in</Link>
          </GoalButton>
        ) : null,
      };
    }
    return {
      initials: initialsFor(user?.fullName, user?.primaryEmailAddress?.emailAddress ?? null),
      // D-493: name (or email local part) and server-verdict role line beside the desktop sidebar avatar.
      identity: signedInIdentityOf(user, access),
      // Carried over unchanged (phase-3 W0): the account menu restyles in a later wave.
      menu: <DeferredMount ms={1500}><AccountMenu /></DeferredMount>,
    };
  }, [isLoaded, isSignedIn, user, access, onReferrerSurface, referrerDoorHref, signInHref]);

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
      account={account}
      welcome={isSignedIn && isLoaded ? <SignedInWelcome access={access} currentPath={path} /> : null}
      languagePicker={isLoaded && !isSignedIn ? <GoalLanguagePicker variant="bar" className="max-w-28" /> : null}
      alertsHref="/alerts"
      // REFER-coverage-invite-header-return (D-1340): on a referrer surface the shell's Refer / Give a
      // referral control opens the same door with the same safe return target as the header Sign in.
      // REFER-shared-pages-give-referral-return (D-2800000): the shared /inbox and /conversation/<n> pages
      // keep their own return target too, while seeker routes keep the bare /refer default.
      giveReferralHref={onReferrerSurface ? referrerDoorHref : sharedPageReturnTo === null ? undefined : referDoorHref(sharedPageReturnTo)}
      radarHref={isLoaded && isSignedIn === true ? "/radar" : null}
      hideBottomBar={HIDE_BOTTOM_BAR.test(path)}
    >
      <GoalLanguageConsent />
      {children}
    </GoalShell>
  );
}

// Kept for any import sites that typed against the old export list.
export const SHELL_TABS: Array<{ to: string; label: string; shortLabel: string }> = [];
