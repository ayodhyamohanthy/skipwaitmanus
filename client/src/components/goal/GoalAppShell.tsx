// The live shell adapter for moved surfaces (D-048 phase 3): it owns the data
// GoalShell deliberately refuses to fetch — the account, the server's verified
// referrer verdict and the seeker's spendable credits — and renders nothing
// else. Unmoved surfaces keep AppShell until their own packet.
import { useLocation } from "wouter";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import type { ReactNode } from "react";
import { useAuth, useUser } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { AccountMenu } from "@/components/AccountMenu";
import { ReferrerFindNudge } from "@/components/continuity/ReferrerFindNudge";
import { GoalLanguageConsent } from "./GoalLanguageConsent";
import { GoalLanguagePicker } from "./GoalLanguagePicker";
import { GoalShell } from "./GoalShell";
import { SignedInWelcome } from "./SignedInWelcome";
import { initialsOf, signedInIdentityOf } from "./SignedInAs";
import { useShellClaimOfferSlots } from "./GoalClaimOfferButton";
import { PasskeyAddOffer } from "./GoalPasskeySignIn";
import type { GoalNavId } from "./nav";

export function GoalAppShell({ active, pageTitle, drawer, referrerSurface = active === "queue", children }: { active: GoalNavId; pageTitle: string; drawer?: ReactNode; referrerSurface?: boolean; children: ReactNode }) {
  const [path] = useLocation();
  // D-057-referrer-continuity.find: the personal-login nudge belongs to Find/discovery entry
  // only (/explore, /explore/:slug and discovered company pages); /ask shares the find nav id
  // but is the composer, not discovery.
  const onFindEntry = active === "find" && (path === "/explore" || path.startsWith("/explore/") || path === "/companies" || path.startsWith("/companies/"));
  const onReferrerSurface = referrerSurface || /^\/(referrer(?:\/|-|$)|verify(?:\/|$)|post-opportunity(?:\/|$))/.test(path);
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const access = useReferrerAccess();
  // D-057 (§0b.8c): a server-verified referrer whose session is code_required keeps
  // the referrer navigation; the surfaces themselves show the in-place step-up.
  const verifiedReferrer = access.status === "verified" || access.status === "code_required";
  // D-467: a two-role person still needs their allowance while acting as a seeker.
  // Conversation callers mark the referrer side explicitly, including inbox entry.
  const credits = useCreditBalance(Boolean(isSignedIn) && !onReferrerSurface);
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
        menu: isSignedIn && isLoaded ? <AccountMenu /> : isLoaded ? <a href={onReferrerSurface ? referrerSignInHref() : "/sign-in"} className="inline-flex min-h-11 items-center text-g-small font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Sign in</a> : undefined,
        identity: isSignedIn && isLoaded ? signedInIdentityOf(user, access) : null,
      }}
      welcome={isSignedIn && isLoaded ? <SignedInWelcome access={access} currentPath={path} /> : null}
      languagePicker={isLoaded && !isSignedIn ? <GoalLanguagePicker variant="bar" className="max-w-28" /> : null}
      alertsHref="/alerts"
      showAlerts={isLoaded && Boolean(isSignedIn)}
      drawer={drawer}
    >
      <GoalLanguageConsent />
      {onFindEntry ? <ReferrerFindNudge /> : null}
      {/* D-437 (3): once per device, a signed-in seeker with no passkey is offered one, whatever way they signed in. */}
      {isLoaded && isSignedIn && access.status === "unverified" ? <PasskeyAddOffer seeker /> : null}
      {children}
    </GoalShell>
  );
}
