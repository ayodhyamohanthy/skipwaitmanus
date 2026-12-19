// GROUP-candidate-ui (D-413 §6.10, D-475): /groups/claim/:token — the candidate's private paid-seat claim.
// The token resolves the allocation for display (GET), then the signed-in candidate confirms (POST).
// The token stays in memory/sessionStorage and never enters the sign-in return path or a rendered link.
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalAppShell, GoalButton, GoalEmptyState, GoalErrorState, GoalNextStep, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import {
  CandidateApiError, PERMISSIONS_PATH, claimSignInHref, confirmClaim, forgetClaimToken, readClaimToken,
  rememberClaimToken, resolveClaim, type ClaimResolve,
} from "./candidateApi";

export const CLAIM_GOAL_LINE = "Claim the referral seat bought for you." as const;

type Phase =
  | { state: "loading" }
  | { state: "unavailable"; message: string }
  | { state: "error"; message: string }
  | { state: "ready"; resolved: ClaimResolve }
  | { state: "claimed"; alreadyClaimed: boolean };

function tokenFromLocation(location: string): string {
  const path = location.split("?")[0] ?? "";
  const prefix = "/groups/claim/";
  if (path.startsWith(prefix)) {
    const raw = path.slice(prefix.length).replace(/\/+$/, "");
    if (raw) { try { return decodeURIComponent(raw); } catch { return raw; } }
  }
  const query = new URLSearchParams(location.split("?")[1] ?? "");
  return query.get("token") ?? "";
}

export default function GoalGroupClaim() {
  useGoalTitle("Claim your Group Plan seat");
  const [location, navigate] = useLocation();
  const { isLoaded, isSignedIn } = useAuth();
  const online = useOnlineStatus();
  const [token] = useState(() => tokenFromLocation(location) || readClaimToken());
  const [phase, setPhase] = useState<Phase>(() => (token ? { state: "loading" } : { state: "unavailable", message: "This invitation link is incomplete." }));
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [claimError, setClaimError] = useState("");

  useEffect(() => {
    if (token) rememberClaimToken(token);
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let live = true;
    setPhase({ state: "loading" });
    void resolveClaim(token).then(resolved => {
      if (live) setPhase({ state: "ready", resolved });
    }, (error: unknown) => {
      if (!live) return;
      const status = error instanceof CandidateApiError ? error.status : 0;
      const message = error instanceof Error ? error.message : "This invitation could not be found.";
      setPhase(status === 404 ? { state: "unavailable", message } : { state: "error", message });
    });
    return () => { live = false; };
  }, [token, attempt]);

  const retry = useCallback(() => { setAttempt(value => value + 1); }, []);

  const claim = async () => {
    if (!token || busy || !online) return;
    setBusy(true); setClaimError("");
    try {
      const result = await confirmClaim(token);
      forgetClaimToken();
      setPhase({ state: "claimed", alreadyClaimed: result.alreadyClaimed });
    } catch (error) {
      if (error instanceof CandidateApiError && error.code === "already_claimed") {
        forgetClaimToken();
        setPhase({ state: "claimed", alreadyClaimed: true });
      } else {
        setClaimError(error instanceof Error ? error.message : "We could not claim this seat.");
      }
    } finally {
      setBusy(false);
    }
  };

  const signIn = () => {
    rememberClaimToken(token);
    navigate(claimSignInHref());
  };

  return (
    <GoalAppShell active="asks" pageTitle="Claim your seat">
      <div className="mx-auto w-full max-w-[696px] px-4 pt-6 pb-10 gdesk:px-8 gdesk:pt-10">
        <header className="min-w-0">
          <h1 className="text-g-display text-g-ink">{CLAIM_GOAL_LINE}</h1>
          <p className="mt-2 text-g-body text-g-ink-2">A Group Plan buyer paid for a SkipWait referral seat for your email. Only you can claim it with your own account.</p>
        </header>
        <div className="mt-6">
          {phase.state === "loading" ? <GoalSkeletonRows density="ask" count={2} className="px-0" /> : null}
          {phase.state === "unavailable" ? (
            <GoalEmptyState title="This invitation could not be found." body={phase.message} action={{ label: "Go to My referrals", href: "/requests" }} />
          ) : null}
          {phase.state === "error" ? (
            <GoalErrorState title="We could not check this invitation." body={phase.message} retry={{ label: "Try again", onClick: retry }} />
          ) : null}
          {phase.state === "ready" && !isLoaded ? <GoalSkeletonRows density="ask" count={1} className="px-0" /> : null}
          {phase.state === "ready" && isLoaded && !isSignedIn ? (
            <GoalNextStep reason="Sign in with the address this seat was bought for. The invitation link stays on this device and is never added to the sign-in address.">
              <GoalButton variant="primary" touch="large" className="mt-4" onClick={signIn}>Sign in to claim this seat</GoalButton>
            </GoalNextStep>
          ) : null}
          {phase.state === "ready" && isLoaded && isSignedIn ? (
            <GoalNextStep reason="Claiming binds this paid seat to your account. It does not let anyone send a referral request for you.">
              <p className="mt-2 text-g-label text-g-ink">Your paid seat is ready to claim.</p>
              <p className="mt-1 text-g-meta text-g-ink-2">After you claim it, you choose whether a buyer may prepare proposals for you to approve. Every send still needs your own approval.</p>
              {claimError ? <p role="alert" className="mt-3 text-g-meta text-g-crimson">{claimError}</p> : null}
              <GoalButton variant="primary" touch="large" className="mt-4" disabledReason={!online ? "Go online to claim this seat" : undefined} onClick={() => { void claim(); }}>
                {busy ? "Claiming…" : "Claim this seat"}
              </GoalButton>
            </GoalNextStep>
          ) : null}
          {phase.state === "claimed" ? (
            <GoalNextStep reason={phase.alreadyClaimed ? "This seat was already claimed by your account." : "Your seat is claimed. Your own balance, documents and decisions stay yours."}>
              <p className="mt-2 text-g-label text-g-ink">Your seat is claimed.</p>
              <p className="mt-1 text-g-meta text-g-ink-2">Open your Group Plan permissions to see proposals waiting for your decision and to choose whether a buyer may prepare proposals for you.</p>
              <GoalButton variant="primary" touch="large" className="mt-4" asChild>
                <Link href={PERMISSIONS_PATH}>Open Group Plan permissions</Link>
              </GoalButton>
            </GoalNextStep>
          ) : null}
        </div>
      </div>
    </GoalAppShell>
  );
}
