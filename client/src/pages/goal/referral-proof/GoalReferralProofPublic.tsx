// REFERRAL-proof-link public page (D-556, D-558, D-569): /proof/:token. Reads the token-only
// public proof and shows only the company, role, verified-employee marker and referral date —
// never a name, email or outcome. Not indexed, no referrer, private no-store fetch.
import { useCallback, useEffect, useState } from "react";
import { useRoute } from "wouter";
import { GoalButton, GoalNextStep, useOnlineStatus } from "@/components/goal";
import type { ReferralProofPublic } from "@shared/referralProof";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import {
  fetchPublicReferralProof, referralProofDateLabel, referralProofErrorMessage,
  REFERRAL_PROOF_UNAVAILABLE, REFERRAL_PROOF_UNAVAILABLE_BODY,
} from "./referralProofData";

export const GOAL_PAGE = { goalLine: "Verified referral." } as const;

type Load =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "error"; message: string }
  | { state: "ready"; proof: ReferralProofPublic };

export default function GoalReferralProofPublic() {
  useGoalTitle("Referral proof");
  const [, params] = useRoute("/proof/:token");
  const token = typeof params?.token === "string" ? params.token : "";
  const online = useOnlineStatus();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  const reload = useCallback(() => { setAttempt(value => value + 1); }, []);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    void fetchPublicReferralProof(token).then(proof => {
      if (!live) return;
      setLoad(proof === null ? { state: "unavailable" } : { state: "ready", proof });
    }, (error: unknown) => {
      if (live) setLoad({ state: "error", message: referralProofErrorMessage(error) });
    });
    return () => { live = false; };
  }, [token, attempt]);

  const frame = (children: React.ReactNode) => (
    <main data-skipwait-screen="referral-proof-public" data-goal-page="referral-proof-public" className="g-scope mx-auto w-full max-w-xl px-4 py-8 gdesk:px-5">
      {children}
    </main>
  );

  if (load.state === "loading") {
    return frame(
      <GoalNextStep reason="Checking this proof link…">
        <p className="mt-2 text-g-meta text-g-ink-2" role="status">Loading the referral proof.</p>
      </GoalNextStep>,
    );
  }

  if (load.state === "unavailable") {
    return frame(
      <header>
        <h1 className="text-g-display text-g-ink">{REFERRAL_PROOF_UNAVAILABLE}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">{REFERRAL_PROOF_UNAVAILABLE_BODY}</p>
      </header>,
    );
  }

  if (load.state === "error") {
    return frame(
      <>
        <header>
          <h1 className="text-g-display text-g-ink">We could not check this proof link.</h1>
          <p className="mt-2 text-g-meta text-g-ink-2" role="alert">{load.message}</p>
        </header>
        {!online ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You’re offline. Reconnect and try again.</p> : null}
        <GoalButton className="mt-4" variant="outline" onClick={reload}>Try again</GoalButton>
      </>,
    );
  }

  const { proof } = load;
  const stageLine = proof.referralStage === "referred"
    ? `A verified employee at ${proof.companyName} referred a candidate for this role.`
    : `A verified employee at ${proof.companyName} accepted a referral request for this role.`;
  return frame(
    <article aria-labelledby="referral-proof-company">
      <p className="flex items-center gap-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
        <span>Verified referral</span>
      </p>
      <h1 id="referral-proof-company" className="mt-2 text-g-display text-g-ink">{proof.companyName}</h1>
      <p className="mt-3 text-g-body text-g-ink">{stageLine}</p>
      <dl className="mt-4 grid gap-2 border-y border-g-hairline py-4 text-g-label">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <dt className="text-g-ink-2">Role</dt>
          <dd className="text-g-ink">{proof.roleTitle}</dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <dt className="text-g-ink-2">{proof.referralStage === "referred" ? "Referred on" : "Accepted on"}</dt>
          <dd className="text-g-ink">{referralProofDateLabel(proof.referralAt)}</dd>
        </div>
      </dl>
      <p className="mt-4 text-g-meta text-g-ink-2">Only the company, role and date are shown. The seeker and the referrer stay private, and both agreed to share this proof.</p>
      <p className="mt-2 text-g-meta text-g-ink-2">
        <a href="/" className="g-hit underline underline-offset-[3px] hover:text-g-ink">What is SkipWait?</a>
      </p>
    </article>,
  );
}
