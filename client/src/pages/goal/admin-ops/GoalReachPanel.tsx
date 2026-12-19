import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { REACH_TELEMETRY_ENABLED, reachReportSchema, type ReachReport } from "@shared/reach";
import { reachInviteWeeklyReportUnavailable, type ReachInviteChannel } from "@shared/reachInvites";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalSheet } from "@/components/goal/GoalSheet";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { usePersistFn } from "@/hooks/usePersistFn";
import { number } from "./goalOpsParts";

const subscribeOnline = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); };
};
const onlineSnapshot = () => navigator.onLine;
const percent = (value: number) => `${Math.round(value * 1000) / 10}%`;
const utc = (value: string) => `${value.slice(0, 19).replace("T", " ")} UTC`;

export interface ReachState {
  query: UseQueryResult<ReachReport, Error>;
  enabled: boolean;
  online: boolean;
}

export function useReachReport(): ReachState {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const client = useQueryClient();
  const online = useSyncExternalStore(subscribeOnline, onlineSnapshot, () => false);
  const enabled = REACH_TELEMETRY_ENABLED && isSignedIn && Boolean(userId);
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const weekStart = monday.toISOString().slice(0, 10);
  const identity = enabled ? userId : null;
  const current = useRef(identity);
  current.current = identity;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const query = useQuery({
    queryKey: ["admin-reach", identity, weekStart], enabled: enabled && online,
    retry: false, gcTime: 0, staleTime: 0, refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const guard = () => {
        if (signal.aborted || !mounted.current || current.current !== identity) throw new DOMException("Cancelled", "AbortError");
      };
      guard();
      const token = await fetchToken();
      guard();
      const response = await fetch(`/api/admin/reach?weekStart=${weekStart}`, {
        credentials: "include", cache: "no-store", signal,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      guard();
      if (!response.ok) throw new Error(response.status === 401 || response.status === 403
        ? "Administrator access is required to read search reach."
        : "Search reach could not be loaded. Try again.");
      const parsed = reachReportSchema.safeParse(await response.json());
      guard();
      if (!parsed.success || parsed.data.weekStart !== weekStart) throw new Error("Search reach returned an invalid report. No figures are shown.");
      return parsed.data;
    },
  });
  useEffect(() => () => {
    const queryKey = ["admin-reach", identity, weekStart];
    void client.cancelQueries({ queryKey, exact: true });
    client.removeQueries({ queryKey, exact: true });
  }, [client, identity, weekStart]);
  return { query, enabled, online };
}

export function GoalReachPanel({ state, onRetry }: { state: ReachState; onRetry(): void }) {
  const { query, enabled, online } = state;
  if (!enabled) return null;
  return (
    <section aria-labelledby="search-reach-heading" className="mt-6 min-w-0 border-t border-g-hairline pt-5 text-g-ink">
      <h2 id="search-reach-heading" className="text-g-heading">Search reach</h2>
      {!online || query.error ? (
        <div role="alert" className="mt-3 text-g-meta">
          <p>{!online ? "You’re offline. Search reach is unavailable until you reconnect." : query.error?.message === "Administrator access is required to read search reach." ? query.error.message : "Search reach is unavailable. No figures are shown as zero."}</p>
          <GoalButton variant="ghost" className="mt-2" onClick={onRetry}>Retry search reach</GoalButton>
        </div>
      ) : query.isFetching || !query.data ? (
        <div role="status" className="mt-3"><p className="text-g-meta">Loading search reach…</p><GoalSkeletonRows density="company" count={2} /></div>
      ) : <ReachFigures report={query.data} />}
    </section>
  );
}

function ReachFigures({ report }: { report: ReachReport }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const partial = Date.parse(report.weekEndExclusive) < Date.parse(`${report.weekStart}T00:00:00.000Z`) + 7 * 86_400_000;
  const reach = report.reach !== null ? percent(report.reach)
    : report.reachLowerBound !== null && report.reachUpperBound !== null
      ? `${percent(report.reachLowerBound)}–${percent(report.reachUpperBound)}` : null;
  return (
    <>
      <p className="mt-2 break-words text-g-meta text-g-ink-2">{partial ? "Current partial week" : "Complete week"} · UTC interval: <GoalNum>{report.weekStart}</GoalNum> to <GoalNum>{utc(report.weekEndExclusive)}</GoalNum> (end excluded).</p>
      <p className="mt-2 text-g-meta text-g-ink-2">Generated <GoalNum>{utc(report.generatedAt)}</GoalNum>. {report.collectionStartedAt === null ? "Collection has not started; no pre-collection baseline is assumed." : <>Collection started <GoalNum>{utc(report.collectionStartedAt)}</GoalNum>.</>}</p>
      <dl className="mt-4 grid gap-4 gdesk:grid-cols-2">
        <div><dt className="text-g-label">Recorded company resolutions</dt><dd className="mt-1 text-g-meta"><GoalNum className="whitespace-normal!">{number(report.reachableSearches)} / {number(report.resolvedSearches)}</GoalNum> reachable / recorded</dd></div>
        <div><dt className="text-g-label">Reach</dt><dd className="mt-1 text-g-meta">{reach === null ? "No observations — reach is unavailable" : <><GoalNum>{reach}</GoalNum>{report.unknownSearches > 0 ? " (unknown supply included in the range)" : null}</>}</dd></div>
      </dl>
      <p className="mt-3 text-g-meta text-g-ink-2">Unknown supply: <GoalNum>{number(report.unknownSearches)}</GoalNum>. Present but unavailable: <GoalNum>{number(report.presentUnavailableSearches)}</GoalNum>. No referrer at resolution: <GoalNum>{number(report.noReferrerSearches)}</GoalNum>.</p>
      <p className="mt-2 text-g-meta text-g-ink-2">Reach is reachable ÷ recorded resolutions, not a promise that a particular request can be sent or answered.</p>
      <ReachInvitations report={report} />
      <div className="mt-4 hidden gdesk:block"><ReachDetails report={report} /></div>
      <div className="mt-4 gdesk:hidden">
        <GoalSheet open={detailsOpen} onOpenChange={setDetailsOpen} trigger={<GoalButton variant="outline">View daily counts and outreach</GoalButton>} title="Search reach details" description="Daily opted-in counts and current outreach gaps.">
          <div className="max-h-[60dvh] overflow-y-auto overscroll-contain py-3"><ReachDetails report={report} /></div>
          <GoalButton variant="outline" className="mt-3 w-full" onClick={() => setDetailsOpen(false)}>Close details</GoalButton>
        </GoalSheet>
      </div>
      <p className="mt-4 max-w-2xl text-g-meta text-g-ink-3">Recorded explicit selections only, not a census of searches. Opt-outs and browser delivery loss are omitted. Authenticated administrators, sandbox and operator activity are excluded; anonymous operator visits cannot be identified. No search text or person-level records appear here.</p>
    </>
  );
}

const INVITE_CHANNEL_LABEL: Record<ReachInviteChannel, string> = {
  company_coverage_invite: "Company coverage invite",
  personal_referral_invite: "Personal referral invite",
};

function ReachInvitations({ report }: { report: ReachReport }) {
  const invites = report.invitationArrivals ?? reachInviteWeeklyReportUnavailable({
    weekStart: report.weekStart, weekEndExclusive: report.weekEndExclusive,
  });
  const stateText = invites.state === "ok"
    ? "Both invitation channels are covered for this week."
    : invites.state === "partial"
      ? "Partial coverage: at least one invitation channel is not covered for this week. Its count is unavailable, not zero."
      : "Invitation arrivals are unavailable for this week. No counts are shown as zero.";
  return (
    <section aria-labelledby="search-reach-invitations-heading" className="mt-5 min-w-0 border-t border-g-hairline pt-4">
      <h3 id="search-reach-invitations-heading" className="text-g-label">Weekly invitation arrivals</h3>
      <p className="mt-1 max-w-2xl text-g-meta text-g-ink-2">Verified referrers and seekers who arrived through an invitation this week, counted once per canonical person at the invitation-completion event. Reward, claim and verification dates are not used.</p>
      <dl className="mt-3 grid gap-4 gdesk:grid-cols-2">
        <div>
          <dt className="text-g-label">Verified referrers arrived through an invite</dt>
          <dd className="mt-1 text-g-meta"><GoalNum>{invites.verifiedReferrersArrivedThroughInvite === null ? "Unavailable" : number(invites.verifiedReferrersArrivedThroughInvite)}</GoalNum></dd>
        </div>
        <div>
          <dt className="text-g-label">Seekers arrived through an invite</dt>
          <dd className="mt-1 text-g-meta"><GoalNum>{invites.seekersArrivedThroughInvite === null ? "Unavailable" : number(invites.seekersArrivedThroughInvite)}</GoalNum></dd>
        </div>
      </dl>
      <p className="mt-2 text-g-meta text-g-ink-2">{stateText}</p>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-g-meta text-g-ink-2">
        {invites.channels.map(channel => (
          <li key={channel.channel}>
            {INVITE_CHANNEL_LABEL[channel.channel]}: {channel.covered && channel.coveredFrom !== null
              ? <>covered since <GoalNum>{utc(channel.coveredFrom)}</GoalNum></>
              : "not covered"}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReachDetails({ report }: { report: ReachReport }) {
  return (
    <>
      <h3 className="text-g-label">Daily signed-in searchers (analytics opted in)</h3>
      <p className="mt-1 text-g-meta text-g-ink-2">Daily counts only, never weekly unique people. Unavailable means missing retention or compatible collection evidence, not zero.</p>
      {report.dailySignedInSearchers.length ? <dl className="mt-2 divide-y divide-g-hairline">{report.dailySignedInSearchers.map(day => (
        <div key={day.dayUtc} className="flex flex-wrap justify-between gap-2 py-2"><dt><GoalNum>{day.dayUtc}</GoalNum></dt><dd><GoalNum>{day.count === null ? "Unavailable" : number(day.count)}</GoalNum></dd></div>
      ))}</dl> : <p className="mt-2 text-g-meta">No daily observations in this interval.</p>}
      <h3 className="mt-5 text-g-label">Companies currently without a referrer</h3>
      <p className="mt-1 text-g-meta text-g-ink-2">Ranked by weekly recorded resolutions. Current presence is checked again; this does not rewrite historical reach.</p>
      {report.outreachState === "unavailable" ? <p role="status" className="mt-3 text-g-meta">Outreach is unavailable because current supply could not be established. This is not an empty list.</p>
        : report.topCompaniesWithoutReferrers.length === 0 ? <p className="mt-3 text-g-meta">No observed company currently meets the no-referrer outreach criteria.</p>
        : <ol className="mt-2 max-h-80 overflow-y-auto overscroll-contain divide-y divide-g-hairline">{report.topCompaniesWithoutReferrers.map(company => (
          <li key={company.companyKey} className="min-w-0 py-3 text-g-meta">
            {company.companySlug ? <a className="inline-flex min-h-11 max-w-full items-center break-all text-g-ink underline underline-offset-4" href={`/explore/${company.companySlug}`}>{company.companyName}</a> : <p className="break-all text-g-label">{company.companyName}</p>}
            {company.domain ? <p className="break-all text-g-ink-2">{company.domain}</p> : null}
            <p>Weekly recorded resolutions: <GoalNum>{number(company.resolvedSearches)}</GoalNum>; no-referrer subset: <GoalNum>{number(company.noReferrerSearches)}</GoalNum>.</p>
          </li>
        ))}</ol>}
    </>
  );
}
