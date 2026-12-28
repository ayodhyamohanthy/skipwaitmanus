// REFERRAL-proof-link (D-556, D-558, D-569): /referral-proof. The signed-in participant sees each
// accepted or referred referral where they are the seeker or the referrer, creates a hash-only
// proof link with their own consent, agrees to the other person's link, copies the active link or
// revokes it. Both sides must consent before the public proof link works; either side can revoke.
// The public link shows only company, role, verified-employee marker and referral date.
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalNextStep, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import type { ReferralProofListItem, ReferralProofListResponse } from "@shared/referralProof";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import { signInRedirectTarget } from "@/lib/signInRedirect";
import {
  consentReferralProof, createReferralProof, fetchReferralProofs, newProofOperationId,
  referralProofDateLabel, referralProofErrorMessage, revokeReferralProof,
  REFERRAL_PROOF_LOAD_ERROR, REFERRAL_PROOF_SIGN_IN_ERROR,
} from "./referralProofData";

export const GOAL_PAGE = { goalLine: "Share proof of a real referral." } as const;

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; items: ReferralProofListItem[] };

function ProofItem({ item, onChanged }: { item: ReferralProofListItem; onChanged(): Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const link = item.link;

  const run = async (key: string, action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    setCopied(false);
    try {
      await action();
      await onChanged();
    } catch (caught) {
      setError(referralProofErrorMessage(caught));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setError(null);
    } catch {
      setError("Copy is unavailable in this browser. Select the link and copy it.");
    }
  };

  const create = () => run("create", () => createReferralProof(item.requestId, newProofOperationId()));
  const consent = () => link && run("consent", () => consentReferralProof(link.id));
  const revoke = () => link && run("revoke", () => revokeReferralProof(link.id));
  const stageWord = item.referralStage === "referred" ? "Referred" : "Accepted";

  return (
    <li className="border-b border-g-hairline py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-g-heading text-g-ink">{item.companyName}</h3>
        <p className="text-g-meta text-g-ink-2">{item.yourRole === "referrer" ? "You referred" : "You were referred"}</p>
      </div>
      <p className="mt-1 text-g-label text-g-ink">{item.roleTitle}</p>
      <p className="mt-1 text-g-meta text-g-ink-2">{stageWord} on {referralProofDateLabel(item.referralAt)}</p>

      {link === null ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <GoalButton size="sm" variant="outline" busy={busy === "create"} busyLabel="Creating…" onClick={() => { void create(); }}>
            Create proof link
          </GoalButton>
          <p className="text-g-meta text-g-ink-2">Both of you must agree before the link shows anything.</p>
        </div>
      ) : null}

      {link?.state === "awaiting_consent" && !link.youConsented ? (
        <div className="mt-3">
          <p className="text-g-meta text-g-ink">The other person asked to share proof. Nothing is shared until you agree.</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <GoalButton size="sm" variant="outline" busy={busy === "consent"} busyLabel="Saving…" onClick={() => { void consent(); }}>
              Agree to share
            </GoalButton>
            <GoalButton size="sm" variant="ghost" busy={busy === "revoke"} busyLabel="Revoking…" onClick={() => { void revoke(); }}>
              Revoke proof link
            </GoalButton>
          </div>
        </div>
      ) : null}

      {link?.state === "awaiting_consent" && link.youConsented ? (
        <div className="mt-3">
          <p className="text-g-meta text-g-ink-2">Waiting for the other person to agree. Nothing is shared yet.</p>
          <GoalButton className="mt-2" size="sm" variant="ghost" busy={busy === "revoke"} busyLabel="Revoking…" onClick={() => { void revoke(); }}>
            Revoke proof link
          </GoalButton>
        </div>
      ) : null}

      {link?.state === "active" && link.url ? (
        <div className="mt-3">
          <label className="text-g-label text-g-ink" htmlFor={`proof-link-${link.id}`}>Proof link</label>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <input
              id={`proof-link-${link.id}`}
              readOnly
              value={link.url}
              onFocus={event => event.currentTarget.select()}
              className="min-h-11 min-w-0 flex-1 rounded-g-control border border-g-hairline bg-g-surface px-3 font-g-mono text-g-meta text-g-ink"
            />
            <GoalButton size="sm" variant="outline" onClick={() => { void copy(link.url ?? ""); }}>Copy link</GoalButton>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <a href={link.url} className="text-g-meta text-g-ink underline underline-offset-[3px]">Open the proof page</a>
            <GoalButton size="sm" variant="ghost" busy={busy === "revoke"} busyLabel="Revoking…" onClick={() => { void revoke(); }}>
              Revoke proof link
            </GoalButton>
          </div>
          <p className="mt-1 text-g-meta text-g-ink-2" role="status">{copied ? "Link copied." : "Anyone with this link sees the company, role and date only."}</p>
        </div>
      ) : null}

      {link?.state === "active" && !link.url ? (
        <p className="mt-3 text-g-meta text-g-ink-2">This proof link is active. Reload to get the link, or revoke it.</p>
      ) : null}

      {link?.state === "revoked" ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-g-meta text-g-ink-2">This proof link was revoked and no longer works.</p>
          <GoalButton size="sm" variant="outline" busy={busy === "create"} busyLabel="Creating…" onClick={() => { void create(); }}>
            Create a new proof link
          </GoalButton>
        </div>
      ) : null}

      {link?.state === "expired" ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-g-meta text-g-ink-2">This proof link expired and no longer works.</p>
          <GoalButton size="sm" variant="outline" busy={busy === "create"} busyLabel="Creating…" onClick={() => { void create(); }}>
            Create a new proof link
          </GoalButton>
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{error}</p> : null}
    </li>
  );
}

export default function GoalReferralProof() {
  useGoalTitle("Referral proofs");
  const { isLoaded, isSignedIn } = useAuth();
  const online = useOnlineStatus();
  const referrerAccess = useReferrerAccess();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  const reload = useCallback(() => { setAttempt(value => value + 1); }, []);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let live = true;
    setLoad(current => current.state === "ready" ? current : { state: "loading" });
    void fetchReferralProofs().then((result: ReferralProofListResponse) => {
      if (live) setLoad({ state: "ready", items: result.items });
    }, (error: unknown) => {
      if (!live) return;
      const message = error instanceof Error && error.message === "sign_in_required" ? REFERRAL_PROOF_SIGN_IN_ERROR : REFERRAL_PROOF_LOAD_ERROR;
      setLoad({ state: "error", message });
    });
    return () => { live = false; };
  }, [isLoaded, isSignedIn, attempt]);

  // The page is shared by seekers and referrers: an existing item names the viewer's role, and an empty or
  // failed list falls back to the referrer-access verdict so a verified referrer still reads their own role.
  const viewerIsReferrer = load.state === "ready" && load.items.length > 0
    ? load.items.some(item => item.yourRole === "referrer")
    : referrerAccess.status === "verified";
  const referralsHref = viewerIsReferrer ? "/queue" : "/requests";
  const headerReason = viewerIsReferrer
    ? "A proof link shows that you, a verified employee at the company, referred someone for a role. Both of you must agree before it works, and either of you can revoke it."
    : "A proof link shows a verified employee at the company referred you for a role. Both of you must agree before it works, and either of you can revoke it.";

  const header = (
    <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
      <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
      <p className="mt-2 text-g-body text-g-ink-2">{headerReason}</p>
    </header>
  );

  if (isLoaded && !isSignedIn) {
    const signInHref = typeof window === "undefined" ? "/sign-in" : signInRedirectTarget(window.location) ?? "/sign-in";
    return (
      <div data-skipwait-screen="referral-proof" data-goal-page="referral-proof" className="g-scope mx-auto w-full max-w-xl pb-10">
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="Sign in to see the referrals you can share proof of.">
            <GoalButton variant="primary" asChild><Link href={signInHref}>Sign in</Link></GoalButton>
          </GoalNextStep>
        </div>
      </div>
    );
  }

  if (!isLoaded || load.state === "loading") {
    return (
      <div data-skipwait-screen="referral-proof" data-goal-page="referral-proof" className="g-scope mx-auto w-full max-w-xl pb-10">
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="Loading your referrals…">
            <GoalButton variant="primary" asChild><Link href="/explore">Search jobs</Link></GoalButton>
          </GoalNextStep>
          <GoalSkeletonRows density="queue" count={3} className="mt-4 px-0" />
        </div>
      </div>
    );
  }

  if (load.state === "error") {
    return (
      <div data-skipwait-screen="referral-proof" data-goal-page="referral-proof" className="g-scope mx-auto w-full max-w-xl pb-10">
        {header}
        <div className="mx-4 my-5 gdesk:mx-5">
          <GoalNextStep reason="We could not load your referrals right now.">
            <GoalButton variant="primary" asChild><Link href={referralsHref}>My referrals</Link></GoalButton>
          </GoalNextStep>
          <GoalErrorState className="mt-4 px-0" title="Your referral proofs did not load." body={load.message} retry={{ label: "Try again", onClick: reload }} />
        </div>
      </div>
    );
  }

  const items = load.items;
  return (
    <div data-skipwait-screen="referral-proof" data-goal-page="referral-proof" className="g-scope mx-auto w-full max-w-xl pb-10">
      {header}
      {!online ? <p role="status" className="mx-4 mt-4 text-g-meta text-g-ink-2 gdesk:mx-5">You’re offline. A new proof link cannot be created or changed until you reconnect.</p> : null}
      <div className="mx-4 my-5 gdesk:mx-5">
        <GoalNextStep reason={items.length === 0
          ? (viewerIsReferrer
            ? "When you accept a referral request, the referral appears here and you can share proof of it."
            : "When a verified employee accepts your referral request, the referral appears here and you can share proof of it.")
          : `${items.length === 1 ? "1 referral is" : `${items.length} referrals are`} ready to share proof of. Create a link; it works after both of you agree.`}>
          <GoalButton variant="primary" asChild><Link href={referralsHref}>My referrals</Link></GoalButton>
        </GoalNextStep>
      </div>
      {items.length === 0 ? (
        <div className="mx-4 gdesk:mx-5">
          <GoalEmptyState title="No accepted referrals yet." body="Once a verified employee accepts your request — or you accept someone’s request — you can create a proof link here." />
        </div>
      ) : (
        <section aria-labelledby="referral-proof-list" className="mx-4 gdesk:mx-5">
          <h2 id="referral-proof-list" className="text-g-heading text-g-ink">Referrals you can share proof of</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">Every link here is opt-in, expires after 90 days and can be revoked at any time.</p>
          <ul aria-label="Referrals you can share proof of" className="mt-2">
            {items.map(item => <ProofItem key={item.requestId} item={item} onChanged={async () => { setAttempt(value => value + 1); }} />)}
          </ul>
        </section>
      )}
    </div>
  );
}
