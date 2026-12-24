// WALL-refer-from-careers (D-568): "Roles you refer for" on the goal referrer
// setup and home. A verified referrer sees the open catalog jobs for their own
// verified employer, answers the /refer employer-policy question (D-508) before
// the first tick, filters by role and location, and ticks the roles they will
// refer for. Each tick is a D-022 wall post; untick closes it. Goal tokens and
// primitives only, no black commit (the page's one primary stays its next step).
import { useEffect, useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalSearchInput } from "@/components/goal/GoalSearchInput";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import type { CompanyAccess } from "@/components/referrer-home/referrerData";
import type { WallCareersJob, WallPolicyAnswer } from "@shared/wallCareersPicks";
import { WallCareerJobRow } from "./WallCareerJobRow";
import { WallPolicyGate } from "./WallPolicyGate";
import {
  fetchWallCareersPicks,
  isWallPicksStepUp,
  tickWallCareerJob,
  untickWallCareerJob,
  wallCareersPicksKey,
  wallPicksErrorCode,
  type WallCareersPicksResponse,
} from "./wallPicksApi";

const SEARCH_DEBOUNCE_MS = 250;

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function WallCareersPicksPanel({ access, headingLevel = 2 }: { access: CompanyAccess; headingLevel?: 2 | 3 }) {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const headingId = useId();
  const locationId = useId();
  const [q, setQ] = useState("");
  const [location, setLocation] = useState("");
  const debouncedQ = useDebouncedValue(q.trim(), SEARCH_DEBOUNCE_MS);
  const [policyAnswer, setPolicyAnswer] = useState<WallPolicyAnswer | null>(null);
  const [showFirstName, setShowFirstName] = useState(false);
  const [alert, setAlert] = useState("");
  const [stepUp, setStepUp] = useState(false);
  const key = wallCareersPicksKey(userId ?? null, { q: debouncedQ, location });
  const stepUpView = stepUp || Boolean(access.codeRequired);
  const picks = useQuery({
    queryKey: key,
    queryFn: () => fetchWallCareersPicks(fetchToken, { q: debouncedQ, location }),
    enabled: Boolean(isSignedIn) && access.verified && !stepUpView,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const handleError = (error: unknown, fallback: string) => {
    if (isWallPicksStepUp(error)) { setStepUp(true); return; }
    const code = wallPicksErrorCode(error);
    if (code === "employer_policy_no") {
      setPolicyAnswer("no");
      setAlert("Your employer’s policy comes first. Nothing was posted.");
      return;
    }
    if (code === "job_closed") {
      setAlert("This role has closed. We refreshed the list.");
      void picks.refetch();
      return;
    }
    if (code === "open_post_cap") {
      setAlert(messageOf(error, "You can keep 25 open posts at once. Untick one to add another."));
      void picks.refetch();
      return;
    }
    if (!online || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      setAlert("You’re offline. Nothing changed. Reconnect, then try again.");
      return;
    }
    setAlert(messageOf(error, fallback));
  };
  const tick = useMutation({
    mutationFn: (job: WallCareersJob) => tickWallCareerJob(fetchToken, job.id, { policyAnswer: policyAnswer ?? "yes", showPosterFirstName: showFirstName }),
    onMutate: () => { setAlert(""); },
    onSuccess: (response, job) => {
      queryClient.setQueryData<WallCareersPicksResponse>(key, current => current ? {
        ...current,
        openPostCount: response.openPostCount,
        jobs: current.jobs.map(item => item.id === job.id ? {
          ...item, picked: true, opportunityId: response.opportunity.id, postExpiresAt: response.opportunity.expiresAt,
        } : item),
      } : current);
    },
    onError: error => handleError(error, "We could not add that role to your wall."),
  });
  const untick = useMutation({
    mutationFn: (job: WallCareersJob) => untickWallCareerJob(fetchToken, job.id),
    onMutate: () => { setAlert(""); },
    onSuccess: (response, job) => {
      queryClient.setQueryData<WallCareersPicksResponse>(key, current => current ? {
        ...current,
        openPostCount: response.openPostCount,
        jobs: current.jobs.map(item => item.id === job.id ? {
          ...item, picked: false, opportunityId: null, postExpiresAt: null,
        } : item),
      } : current);
    },
    onError: error => handleError(error, "We could not remove that role from your wall."),
  });

  if (!access.verified) return null;
  const data = picks.data;
  const companyName = data?.company?.name ?? access.companyName ?? access.domain;
  const busy = tick.isPending || untick.isPending;
  const pendingJobId = tick.isPending ? tick.variables?.id ?? null : untick.isPending ? untick.variables?.id ?? null : null;
  const canTick = policyAnswer === "yes" || policyAnswer === "unsure";
  const capReached = Boolean(data && data.openPostCount >= data.maxOpenPosts);
  const filtersActive = debouncedQ.length > 0 || location.length > 0;
  const locationOptions = data
    ? Object.entries(data.facets.locations).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    : [];
  const options = location && !locationOptions.some(([label]) => label === location) ? [[location, 0] as [string, number], ...locationOptions] : locationOptions;
  const state = stepUpView || (picks.isError && isWallPicksStepUp(picks.error)) ? "step-up" : picks.isPending ? "loading" : picks.isError ? "error" : data && data.jobs.length === 0 ? "empty" : data && !canTick ? "policy" : "ready";
  const Heading = headingLevel === 3 ? "h3" : "h2";

  return (
    <section aria-labelledby={headingId} aria-busy={picks.isPending || picks.isFetching ? "true" : undefined} data-testid="wall-careers-picks" data-state={state} className="rounded-g-tile border border-g-hairline p-4 gdesk:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Heading id={headingId} className="text-g-heading text-g-ink">Roles you refer for</Heading>
          <p className="mt-1 max-w-[640px] text-g-meta text-g-ink-2">
            Tick the open roles at {companyName} you will refer for. Each tick puts a live post on the wall with the job’s posting link.
          </p>
        </div>
        {data ? (
          <p data-testid="wall-picks-count" className="shrink-0 text-g-meta text-g-ink-2">
            <GoalNum>{data.openPostCount}</GoalNum> of <GoalNum>{data.maxOpenPosts}</GoalNum> open posts
          </p>
        ) : null}
      </header>

      {!online ? (
        <p data-testid="wall-picks-offline" role="status" className="mt-3 flex items-center gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-g-ink" />
          You’re offline. Reconnect to change the roles you refer for.
        </p>
      ) : null}

      {state === "step-up" ? (
        <div data-testid="wall-picks-step-up" className="mt-3">
          <p role="status" className="text-g-meta text-g-ink">Confirm your work email with a code to choose the roles you refer for. Nothing else changed.</p>
          <Link href="/queue" className="mt-2 inline-flex min-h-11 items-center text-g-meta font-medium text-g-ink underline underline-offset-2">Confirm your work email</Link>
        </div>
      ) : picks.isPending ? (
        <div className="mt-3">
          <p className="sr-only">Loading the open roles at {companyName}</p>
          <GoalSkeletonRows density="queue" count={3} className="px-0" />
        </div>
      ) : picks.isError ? (
        <div data-testid="wall-picks-error" aria-live="polite" className="mt-3">
          <p className="text-g-label text-g-ink">We could not load your company’s roles.</p>
          <p className="mt-1 text-g-meta text-g-ink-2">{messageOf(picks.error, "Check your connection and try again.")}</p>
          <GoalButton className="mt-2" flush size="sm" variant="ghost" busy={picks.isFetching} busyLabel="Trying again…" onClick={() => { void picks.refetch(); }}>Try again</GoalButton>
        </div>
      ) : data ? (
        data.totalOpenJobs === 0 ? (
          <p data-testid="wall-picks-empty" className="mt-3 text-g-meta text-g-ink-2">No open jobs are listed for {companyName} yet.</p>
        ) : (
          <>
            <WallPolicyGate answer={policyAnswer} onAnswer={next => { setPolicyAnswer(next); setAlert(""); }} companyName={companyName} />
            {policyAnswer === "no" ? null : canTick ? (
              <>
                <div className="mt-4 grid gap-3 gdesk:grid-cols-[minmax(0,1fr)_220px]">
                  <GoalSearchInput label="Search open roles" value={q} onChange={setQ} placeholder="Role or team" />
                  <div>
                    <label htmlFor={locationId} className="sr-only">Location</label>
                    <select
                      id={locationId}
                      aria-label="Location"
                      value={location}
                      onChange={event => { setLocation(event.target.value); setAlert(""); }}
                      className="h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-label text-g-ink max-gdesk:h-12"
                    >
                      <option value="">All locations</option>
                      {options.map(([label, count]) => (
                        <option key={label} value={label}>{count > 0 ? `${label} (${count})` : label}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="mt-3 flex min-h-11 items-center gap-2 text-g-meta text-g-ink-2">
                  <input type="checkbox" className="size-4 shrink-0 accent-g-ink" checked={showFirstName} onChange={event => setShowFirstName(event.target.checked)} />
                  Show my first name on the posts I tick. Otherwise the wall says “a verified employee”.
                </label>
                {alert ? <p data-testid="wall-picks-alert" role="alert" className="mt-3 text-g-meta text-g-ink">{alert}</p> : null}
                {capReached ? (
                  <p data-testid="wall-picks-cap" role="status" className="mt-3 text-g-meta text-g-ink-2">
                    You have <GoalNum>{data.maxOpenPosts}</GoalNum> open posts. Untick one to add another.
                  </p>
                ) : null}
                {data.jobs.length === 0 ? (
                  <div data-testid="wall-picks-empty" className="mt-4">
                    <p className="text-g-meta text-g-ink-2">No open jobs match those filters.</p>
                    <GoalButton className="mt-2" flush size="sm" variant="ghost" onClick={() => { setQ(""); setLocation(""); }}>Clear filters</GoalButton>
                  </div>
                ) : (
                  <ul className="mt-3 grid gap-2">
                    {data.jobs.map(job => {
                      const blockedByCap = capReached && !job.picked;
                      const disabled = !online || busy || blockedByCap;
                      const disabledReason = !online ? "Reconnect to change your roles." : blockedByCap ? `${data.maxOpenPosts} open posts is the limit. Untick one to add another.` : undefined;
                      return (
                        <WallCareerJobRow
                          key={job.id}
                          job={job}
                          disabled={disabled}
                          busy={pendingJobId === job.id}
                          disabledReason={disabledReason}
                          onToggle={(selected, next) => {
                            if (disabled || !canTick) return;
                            setAlert("");
                            if (next) tick.mutate(selected);
                            else untick.mutate(selected);
                          }}
                        />
                      );
                    })}
                  </ul>
                )}
              </>
            ) : null}
          </>
        )
      ) : null}
    </section>
  );
}
