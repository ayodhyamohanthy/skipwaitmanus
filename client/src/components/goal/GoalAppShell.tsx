// The live shell adapter for moved surfaces (D-048 phase 3): it owns the data
// GoalShell deliberately refuses to fetch — the account, the server's verified
// referrer verdict and the seeker's spendable credits — and renders nothing
// else. Unmoved surfaces keep AppShell until their own packet.
import type { ReactNode } from "react";
import { useAuth, useUser } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { useCreditBalance } from "@/hooks/useCreditBalance";
import { AccountMenu } from "@/components/AccountMenu";
import { GoalLanguageConsent } from "./GoalLanguageConsent";
import { GoalLanguagePicker } from "./GoalLanguagePicker";
import { GoalShell } from "./GoalShell";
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

export function GoalAppShell({ active, pageTitle, drawer, children }: { active: GoalNavId; pageTitle: string; drawer?: ReactNode; children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const access = useReferrerAccess();
  // D-057 (§0b.8c): a server-verified referrer whose session is code_required keeps
  // the referrer navigation; the surfaces themselves show the in-place step-up.
  const verifiedReferrer = access.status === "verified" || access.status === "code_required";
  // A verified referrer never sees a credits pill (D-055); wait for the verdict
  // instead of flashing one while it is checked. The same holds while the session
  // only needs its step-up: the person is the server's verified referrer either way.
  const credits = useCreditBalance(isSignedIn && access.status !== "verified" && access.status !== "code_required" && access.status !== "checking");
  return (
    <GoalShell
      active={active}
      verifiedReferrer={verifiedReferrer}
      pageTitle={pageTitle}
      credits={credits}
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
