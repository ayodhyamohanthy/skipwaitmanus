import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { readApiJson } from "@/lib/apiResponse";
import { BEST_BETS_ENABLED, BEST_BETS_PATH, bestBetsResponseSchema, type BestBet } from "@shared/bestBets";

const BEST_BETS_LOAD_ERROR = "We could not load your best bets. Try again.";

function askHref(bet: BestBet): string {
  return `/ask?jobUrl=${encodeURIComponent(bet.applyUrl)}`;
}

function BetRow({ bet }: { bet: BestBet }) {
  const where = bet.location ?? (bet.workMode === "remote" ? "Remote" : null);
  return <li className="border-t border-g-hairline py-3 first:border-t-0 first:pt-0">
    <h3 className="text-g-label text-g-ink"><Link href={askHref(bet)} className="underline-offset-2 hover:underline">{bet.title}</Link></h3>
    <p className="mt-1 text-g-meta text-g-ink-2">{bet.companyName}{where ? ` · ${where}` : ""}</p>
    <p className="mt-1 text-g-meta text-g-ink-2">{bet.reason}</p>
    <div className="mt-2"><GoalButton variant="outline" asChild><a href={askHref(bet)}>Ask for a referral</a></GoalButton></div>
  </li>;
}

/**
 * Your best bets (D-456, D-475): up to ten open jobs from the saved profile,
 * ranked by fit then by current referrer visibility. Dark until its release row
 * flips BEST_BETS_ENABLED; it takes no input and never implies a referral.
 */
/** How long the best-bets request may take before the section says so and offers Try again. */
export const BEST_BETS_TIMEOUT_MS = 5_000;

function BestBetsSection() {
  const { isSignedIn, userId, getToken } = useAuth();
  const online = useOnlineStatus();
  const best = useQuery({
    queryKey: ["best-bets", userId],
    enabled: isSignedIn && online,
    retry: false, staleTime: 5 * 60_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const token = await getToken();
      // SCORECARD-best-bets-bound (owner, 21 Dec 2026): the section used to sit on a skeleton for as long as the
      // request took, so a slow or stuck answer outlived the page. It is now bounded, and a request that misses the
      // bound becomes the real retry state instead of a placeholder that never resolves.
      const timeout = AbortSignal.timeout(BEST_BETS_TIMEOUT_MS);
      const response = await fetch(BEST_BETS_PATH, {
        credentials: "include", cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const payload = await readApiJson(response, BEST_BETS_LOAD_ERROR);
      const parsed = bestBetsResponseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new Error(BEST_BETS_LOAD_ERROR);
      return parsed.data;
    },
  });
  if (!isSignedIn) return null;
  const data = best.data;
  return <section data-testid="best-bets" aria-label="Your best bets" aria-busy={online && best.isFetching || undefined} className="mx-4 mt-5 border border-g-hairline p-4 gdesk:mx-5">
    <h2 className="text-g-heading text-g-ink">Your best bets</h2>
    <div className="mt-2 text-g-meta text-g-ink-2">
      {!online && !data ? <p>You’re offline. Connect to see your best bets.</p> : <>
        {!online ? <p>You’re offline. Showing the best bets you last loaded; roles may have changed.</p> : null}
        {online && best.isPending ? <div role="status" aria-label="Loading your best bets"><p>Loading your best bets…</p><GoalSkeletonRows density="queue" count={3} className="mt-3" /></div>
          : online && best.isError ? <>
            <p role="alert">{BEST_BETS_LOAD_ERROR}</p>
            <GoalButton variant="outline" className="mt-3" disabledReason={online ? undefined : "Connect to retry"} onClick={() => { void best.refetch(); }}>Try again</GoalButton>
          </> : !data ? null
            : data.profilePrompt ? <>
              <p>Add your title and city to see your best bets.</p>
              <div className="mt-3"><Link href="/onboarding" className="text-g-ink underline underline-offset-2">Add your title and city</Link></div>
            </>
              : data.bets.length === 0 ? <>
                <p>No best bets match your saved profile yet.</p>
                <div className="mt-3"><Link href="/onboarding" className="text-g-ink underline underline-offset-2">Update your profile</Link></div>
              </>
                : <>
                  <p>Open roles that fit your saved profile, ranked by fit, then by whether a verified employee can see requests.</p>
                  <ul className="mt-3">{data.bets.map(bet => <BetRow key={bet.jobId} bet={bet} />)}</ul>
                  <p className="mt-3 text-g-ink-3">A match is not a referral. Employees choose whether to help.</p>
                </>}
      </>}
    </div>
  </section>;
}

export default function BestBets() {
  return BEST_BETS_ENABLED ? <BestBetsSection /> : null;
}
