import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalJobTitleLink } from "@/components/goal/GoalJobTitleLink";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { readApiJson } from "@/lib/apiResponse";
import { saveAskPrefill } from "@/lib/askPrefill";
import { withTimeBound } from "@/lib/abortSignals";
import { useAfterFirstPaint } from "@/lib/useAfterFirstPaint";
import { BEST_BETS_ENABLED, BEST_BETS_PATH, bestBetsResponseSchema, type BestBet } from "@shared/bestBets";

export const BEST_BETS_LOAD_ERROR = "We could not load your best bets. Try again.";
/** A cold phone load can miss the first bound with nothing actually wrong, so the section tries once more before it says anything failed. */
export const BEST_BETS_ATTEMPTS = 2;
/** A slow answer is not an outage: it says so in its own words instead of the failure copy. */
export const BEST_BETS_SLOW_COPY = "Your best bets are taking longer than usual. Check your connection, then try again.";

/** The request ran out of its own time bound. Kept distinct from a real failure so the section never calls a slow answer broken. */
export class BestBetsTimeoutError extends Error {
  constructor() { super(BEST_BETS_SLOW_COPY); this.name = "BestBetsTimeoutError"; }
}

type BestBetsRequest = {
  signal?: AbortSignal;
  token: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  attempts?: number;
};

async function requestBestBets(signal: AbortSignal | undefined, token: string | null, timeoutMs: number, fetchImpl: typeof fetch) {
  // WEBAPP-61 (24 Dec 2026): this used AbortSignal.timeout and AbortSignal.any, which Safari only
  // grew in 16 and 17.4, so an iPhone on iOS 15 threw on the first line and lost the whole section.
  const bound = withTimeBound(timeoutMs, signal);
  try {
    const response = await fetchImpl(BEST_BETS_PATH, {
      credentials: "include", cache: "no-store", signal: bound.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const payload = await readApiJson(response, BEST_BETS_LOAD_ERROR);
    const parsed = bestBetsResponseSchema.safeParse(payload);
    if (!response.ok || !parsed.success) throw new Error(BEST_BETS_LOAD_ERROR);
    return parsed.data;
  } catch (error) {
    // Only the section's own bound turns into the slow copy; the caller leaving the page is not a failure to report.
    if (bound.didTimeOut() && !signal?.aborted) throw new BestBetsTimeoutError();
    throw error;
  } finally {
    bound.done();
  }
}

/**
 * The section's read, with one automatic retry inside the same 5s-per-attempt bound (SCORECARD-best-bets-bound, owner,
 * 21 Dec 2026): a cold-load miss retries before any failure is shown, and the caller's own abort never retries.
 */
export async function loadBestBets({ signal, token, fetchImpl = fetch, timeoutMs = BEST_BETS_TIMEOUT_MS, attempts = BEST_BETS_ATTEMPTS }: BestBetsRequest) {
  let lastError: unknown = new Error(BEST_BETS_LOAD_ERROR);
  for (let attempt = 0; attempt < Math.max(1, attempts); attempt += 1) {
    try { return await requestBestBets(signal, token, timeoutMs, fetchImpl); }
    catch (error) {
      lastError = error;
      if (signal?.aborted) throw error;
    }
  }
  throw lastError;
}

function askHref(bet: BestBet): string {
  return `/ask?jobUrl=${encodeURIComponent(bet.applyUrl)}`;
}

function BetRow({ bet }: { bet: BestBet }) {
  const where = bet.location ?? (bet.workMode === "remote" ? "Remote" : null);
  const href = askHref(bet);
  // ASK-fresh-link-wins: the bet the seeker follows beats any older saved ask prefill on /ask.
  const remember = () => { saveAskPrefill({ companySlug: null, targetRoleUrl: bet.applyUrl, note: "" }); };
  return <li className="border-t border-g-hairline py-3 first:border-t-0 first:pt-0">
    <h3 className="text-g-label text-g-ink"><GoalJobTitleLink title={bet.title} companyName={bet.companyName} applyUrl={bet.applyUrl} /></h3>
    <p className="mt-1 text-g-meta text-g-ink-2">{bet.companyName}{where ? ` · ${where}` : ""}</p>
    <p className="mt-1 text-g-meta text-g-ink-2">{bet.reason}</p>
    <div className="mt-2"><GoalButton variant="outline" asChild><a href={href} onClick={remember}>Ask for a referral</a></GoalButton></div>
  </li>;
}

/**
 * Your best bets (D-456, D-475): up to ten open jobs from the saved profile,
 * ranked by fit then by current referrer visibility. BEST_BETS_ENABLED is on
 * (shared/bestBets.ts:11); it takes no input and never implies a referral.
 */
/** How long the best-bets request may take before the section says so and offers Try again. */
export const BEST_BETS_TIMEOUT_MS = 5_000;

function BestBetsSection() {
  const { isSignedIn, userId, getToken } = useAuth();
  const online = useOnlineStatus();
  // EXPLORE-first-paint-wave (31 Dec 2026): this section sits below the fold and never gates the page's own
  // rows, so its read starts after the first paint instead of competing with them for the pipe.
  const afterFirstPaint = useAfterFirstPaint();
  const best = useQuery({
    queryKey: ["best-bets", userId],
    enabled: isSignedIn && online && afterFirstPaint,
    retry: false, staleTime: 5 * 60_000, gcTime: 5 * 60_000, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const token = await getToken();
      // SCORECARD-best-bets-bound (owner, 21 Dec 2026): the section used to sit on a skeleton for as long as the
      // request took, so a slow or stuck answer outlived the page. The bound stays; what changed is what it renders:
      // one automatic retry first, and a slow answer gets its own words rather than the failure copy.
      return loadBestBets({ signal, token });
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
            <p role="alert">{best.error instanceof BestBetsTimeoutError ? BEST_BETS_SLOW_COPY : BEST_BETS_LOAD_ERROR}</p>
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
