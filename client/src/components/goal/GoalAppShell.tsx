// The live shell adapter for moved surfaces (D-048 phase 3): it owns the data
// GoalShell deliberately refuses to fetch — the account, the server's verified
// referrer verdict and the seeker's spendable credits — and renders nothing
// else. Unmoved surfaces keep AppShell until their own packet.
import { useLocation } from "wouter";
import type { ReactNode } from "react";
import { useAuth, useUser } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { AccountMenu } from "@/components/AccountMenu";
import { GoalLanguageConsent } from "./GoalLanguageConsent";
import { GoalLanguagePicker } from "./GoalLanguagePicker";
import { GoalShell } from "./GoalShell";
import { useShellClaimOfferSlots } from "./GoalClaimOfferButton";
import { PasskeyAddOffer } from "./GoalPasskeySignIn";
import type { GoalNavId } from "./nav";

function initialsOf(user: ReturnType<typeof useUser>["user"]): string {
  if (!user) return "";
  const name = user.fullName?.trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    const first = parts[0]?.[0] ?? "";
    const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
    return `${first}${last}`.toUpperCase();
  }
  const email = user.primaryEmailAddress?.emailAddress ?? user.emailAddresses[0]?.emailAddress ?? "";
  return email.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
}

export function GoalAppShell({ active, pageTitle, drawer, referrerSurface = active === "queue", children }: { active: GoalNavId; pageTitle: string; drawer?: ReactNode; referrerSurface?: boolean; children: ReactNode }) {
  const [path] = useLocation();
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
      account={{ initials: isSignedIn && isLoaded ? initialsOf(user) : "", menu: isSignedIn && isLoaded ? <AccountMenu /> : undefined }}
      languagePicker={isLoaded && !isSignedIn ? <GoalLanguagePicker variant="bar" className="max-w-28" /> : null}
      alertsHref="/alerts"
      drawer={drawer}
    >
      <GoalLanguageConsent />
      {/* D-437 (3): once per device, a signed-in seeker with no passkey is offered one, whatever way they signed in. */}
      {isLoaded && isSignedIn && access.status === "unverified" ? <PasskeyAddOffer seeker /> : null}
      {children}
    </GoalShell>
  );
}
