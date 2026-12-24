// Goal /trust-score card (TRUST-scoring-ui, D-478 v1.1). Strictly private:
// renders only while TRUST_SCORING_ENABLED is on, and only for a signed-in
// account. The server remains the authority for scores, ratios and checks.
import { useQuery } from "@tanstack/react-query";
import { useId, type ReactNode } from "react";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { TRUST_SCORING_ENABLED, twoSidedScoreSummaryResponseSchema } from "@shared/twoSidedScoring";
import { getJson } from "@/components/referrer-home/referrerData";
import { takePrefetchedTrust } from "@/lib/shellPrefetch";

const LOAD_FAILED = "We could not load your private trust score. Try again.";

type Props = { role?: "referrer" | "seeker"; fallback?: ReactNode };

export function TrustScoreCard(props: Props) {
  const { isSignedIn, userId } = useAuth();
  if (!TRUST_SCORING_ENABLED || !isSignedIn || !userId) return <>{props.fallback ?? null}</>;
  return <TrustScoreCardInner key={userId} role={props.role} userId={userId} />;
}

function TrustScoreCardInner({ role, userId }: { role?: "referrer" | "seeker"; userId: string }) {
  const { getToken } = useAuth();
  const getAccessToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const headingId = useId();
  const summary = useQuery({
    queryKey: ["trust-score-summary", userId],
    queryFn: async () => getJson("/api/trust/score-summary", getAccessToken, twoSidedScoreSummaryResponseSchema, LOAD_FAILED, takePrefetchedTrust()),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const showReferrer = !role || role === "referrer";
  const showSeeker = !role || role === "seeker";

  return (
    <section aria-labelledby={headingId} aria-busy={summary.isFetching || undefined} className="min-w-0 rounded-g-tile border border-g-hairline p-4">
      <h2 id={headingId} className="text-balance text-g-label font-semibold text-g-ink">Your private referral score</h2>
      <p className="mt-1 text-g-meta text-g-ink-3">Private to you. Never ranked, never public.</p>
      <div className="mt-3" aria-live="polite">
        {!online ? <p className="text-g-meta text-g-ink-2">You’re offline. Reconnect to check your record.</p>
          : summary.isPending ? <p className="text-g-meta text-g-ink-2">Checking your referral record…</p>
            : summary.isError ? <>
              <p className="text-g-meta text-g-ink-2">{LOAD_FAILED}</p>
              <GoalButton variant="ghost" size="sm" busy={summary.isFetching} busyLabel="Trying again…" onClick={() => { void summary.refetch(); }}>Try again</GoalButton>
            </>
              : summary.data ? (
                <>
                  {showReferrer && summary.data.referrer ? (
                    <div className="mt-2">
                      <p className="text-g-meta text-g-ink-2">{summary.data.referrer.ratioLabel}</p>
                      <p className="mt-1 text-g-meta text-g-ink-2">
                        Score: {summary.data.referrer.score === null ? "Building record" : <GoalNum>{summary.data.referrer.score}</GoalNum>}
                      </p>
                      {summary.data.referrer.checks.length > 0 ? (
                        <p className="mt-1 text-g-meta text-g-ink-2">Review prompt: {summary.data.referrer.checks.join(", ")}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {showSeeker && summary.data.seeker ? (
                    <div className="mt-2">
                      <p className="text-g-meta text-g-ink-2">{summary.data.seeker.ratioLabel}</p>
                      <p className="mt-1 text-g-meta text-g-ink-2">
                        Score: {summary.data.seeker.score === null ? "Building record" : <GoalNum>{summary.data.seeker.score}</GoalNum>}
                      </p>
                      {summary.data.seeker.checks.length > 0 ? (
                        <p className="mt-1 text-g-meta text-g-ink-2">Review prompt: {summary.data.seeker.checks.join(", ")}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {(!summary.data.referrer && !summary.data.seeker) ? (
                    <p className="text-g-meta text-g-ink-2">Building your record.</p>
                  ) : null}
                </>
              ) : null}
      </div>
    </section>
  );
}

export default TrustScoreCard;
