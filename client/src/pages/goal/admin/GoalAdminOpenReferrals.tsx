// OPEN-metrics (D-425, D-531): private admin panel for the Open to referrals
// pilot's measured numbers. Supplied-snapshot aggregates only: every numerator,
// denominator, timing sample, gap and missing source. No names, emails or text.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearch } from "wouter";
import { useAuth } from "@/_core/auth";
import { ADMIN_ACCESS_MESSAGE, AdminAccessError, adminRequest, adminRetry } from "@/components/admin/adminApi";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalStatus, type GoalStatusValue } from "@/components/goal/GoalStatus";
import { adminCompanyListResponseSchema, type AdminCompany } from "@shared/companies";
import { OPEN_TO_REFERRALS_ENABLED } from "@shared/openToReferrals";
import {
  openReferralMetricsQuerySchema, openReferralMetricsReportSchema,
  type OpenReferralMetric, type OpenReferralMetricsQuery, type OpenReferralMetricsReport, type OpenReferralMetricsReason,
} from "@shared/openToReferralsMetrics";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";
import { AdminGoalFrame, AdminGoalHeading } from "./AdminGoalFrame";
import { countCopy, defaultStartDate, GATE_COPY, periodFromStartDate, rateCopy, reasonCopy, timingCopy, VERDICT_COPY } from "./openReferralsPanelCopy";

export const GOAL_PAGE = { goalLine: "Judge Open to referrals from honest numbers." } as const;
const BODY = "Private supplied-snapshot aggregates: each numerator, denominator, timing sample, gap and missing source. No personal data.";
const FIELD = "mt-1 block min-h-11 w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink";
const CARD = "border border-g-hairline bg-g-surface p-4";

type Applied = { query: OpenReferralMetricsQuery; attempt: number };

function initialFromSearch(search: string, today: Date): { startDate: string; companyIds: number[]; query: OpenReferralMetricsQuery | null } {
  const params = new URLSearchParams(search);
  const start = params.get("start") ?? "";
  const tokens = (params.get("companies") ?? "").split(",").map(token => token.trim()).filter(Boolean);
  const period = periodFromStartDate(start);
  const validTokens = tokens.length >= 1 && tokens.length <= 5 && tokens.every(token => /^[1-9][0-9]{0,9}$/.test(token));
  const parsed = period && validTokens
    ? openReferralMetricsQuerySchema.safeParse({ ...period, companyIds: tokens.map(Number) })
    : null;
  if (parsed?.success) return { startDate: start, companyIds: parsed.data.companyIds, query: parsed.data };
  return { startDate: defaultStartDate(today), companyIds: [], query: null };
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return online;
}

function Reasons({ reasons }: { reasons: readonly OpenReferralMetricsReason[] }) {
  if (!reasons.length) return null;
  return (
    <ul aria-label="Missing sources and gaps" className="mt-2 list-disc space-y-1 pl-4 text-g-meta text-g-ink-2">
      {reasons.map(reason => <li key={reason}>{reasonCopy(reason)}</li>)}
    </ul>
  );
}

function Counts({ metric, showRate = true }: { metric: OpenReferralMetric; showRate?: boolean }) {
  return (
    <p className="mt-2 text-g-meta text-g-ink-2">
      {`Numerator: ${countCopy(metric.numerator)} · Denominator: ${countCopy(metric.denominator)}`}
      {showRate ? ` · Rate: ${rateCopy(metric.rate)}` : null}
    </p>
  );
}

function MetricCard({ title, metric, children }: { title: string; metric: OpenReferralMetric; children: ReactNode }) {
  const tone: GoalStatusValue = metric.state === "unavailable" ? "withdrawn" : metric.gate === "kill" ? "expired" : metric.gate === "met" ? "referred" : "waiting";
  return (
    <section aria-label={title} className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-g-label text-g-ink">{title}</h2>
        <GoalStatus status={tone} label={metric.state === "unavailable" ? "Unavailable — not zero" : GATE_COPY[metric.gate]} />
      </div>
      {children}
      <p className="mt-2 text-g-meta text-g-ink-3">{`Samples: ${metric.samplesCount} · Gaps: ${metric.gapCount}`}</p>
      <Reasons reasons={metric.reasons} />
    </section>
  );
}

function ReportView({ report, companies }: { report: OpenReferralMetricsReport; companies: readonly AdminCompany[] }) {
  const names = report.query.companyIds.map(id => companies.find(company => company.id === id)?.name ?? `Company #${id}`);
  return (
    <section aria-labelledby="open-referrals-report-heading" className="mt-6 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="open-referrals-report-heading" className="text-g-heading">Supplied snapshot</h2>
        <GoalStatus status={report.verdict === "kill" ? "expired" : "withdrawn"} label={VERDICT_COPY[report.verdict]} />
      </div>
      <p className="mt-2 text-g-meta text-g-ink-2">{`Version ${report.version} · ${report.query.startAt} to ${report.query.endExclusive} (end excluded) · ${names.join(", ")}`}</p>
      <p className="mt-1 text-g-meta text-g-ink-2">Nothing here is a production pass: every metric shows its own gate or its missing source.</p>
      {report.reasons.length ? (
        <div className="mt-3">
          <h3 className="text-g-label text-g-ink-2">Missing sources and gaps</h3>
          <Reasons reasons={report.reasons} />
        </div>
      ) : null}
      <div className="mt-4 grid gap-4 gdesk:grid-cols-2">
        <MetricCard title="Opt-in after a sent request" metric={report.optIn}>
          <p className="mt-2 text-g-meta text-g-ink-2">{`Opted-in seekers: ${countCopy(report.optIn.optedInSeekers)} · Active at period end: ${countCopy(report.optIn.activeAtEnd)} · After-request grants: ${countCopy(report.optIn.afterRequestGrants)}`}</p>
          <p className="mt-1 text-g-meta text-g-ink-3">Target: at least 30% opt in after a sent request.</p>
          <Counts metric={report.optIn} />
        </MetricCard>
        <MetricCard title="Seekers receiving an interest" metric={report.interest}>
          <p className="mt-2 text-g-meta text-g-ink-2">{`Interests in this period: ${countCopy(report.interest.interests)}`}</p>
          <p className="mt-1 text-g-meta text-g-ink-3">Target: at least 20% of opted-in seekers receive an interest.</p>
          <Counts metric={report.interest} />
        </MetricCard>
        <MetricCard title="Acceptance faster than ordinary" metric={report.acceptance}>
          <p className="mt-2 text-g-meta text-g-ink-2">{`Requests: ${countCopy(report.acceptance.requests)} · Accepted requests: ${countCopy(report.acceptance.acceptedRequests)}`}</p>
          <ul className="mt-2 space-y-1 text-g-meta text-g-ink-2">
            <li>{timingCopy(report.acceptance.interestToAcceptance)}</li>
            <li>{timingCopy(report.acceptance.visibilityToAcceptance)}</li>
            <li>{`Ordinary requests — ${timingCopy(report.acceptance.ordinaryVisibilityToAcceptance)}`}</li>
          </ul>
          <p className="mt-1 text-g-meta text-g-ink-3">Target: at least half accepted faster than the ordinary median.</p>
          <Counts metric={report.acceptance} />
        </MetricCard>
        <MetricCard title="Weekly referrer activity" metric={report.activity}>
          <p className="mt-2 text-g-meta text-g-ink-2">{`Current week: ${countCopy(report.activity.currentWeek)} · Previous week: ${countCopy(report.activity.previousWeek)} · Pre-pilot weeks: ${countCopy(report.activity.prePilotWeek)} and ${countCopy(report.activity.prePilotPreviousWeek)} · Baseline mean: ${countCopy(report.activity.baselineWeeklyMean)}`}</p>
          <p className="mt-1 text-g-meta text-g-ink-3">Target: current-week active referrers above the two pre-pilot weeks' mean.</p>
          <Counts metric={report.activity} showRate={false} />
        </MetricCard>
        <MetricCard title="Opt-out after an interest" metric={report.optOut}>
          <p className="mt-2 text-g-meta text-g-ink-3">Kill if opt-outs after an interest exceed 10% of interested seekers.</p>
          <Counts metric={report.optOut} />
        </MetricCard>
        <MetricCard title="Privacy complaints" metric={report.privacy}>
          <p className="mt-2 text-g-meta text-g-ink-2">{`Structured complaints: ${countCopy(report.privacy.numerator)}`}</p>
          <p className="mt-1 text-g-meta text-g-ink-3">Kill at once on any structured privacy complaint.</p>
          <Counts metric={report.privacy} showRate={false} />
        </MetricCard>
      </div>
    </section>
  );
}

export function GoalAdminOpenReferrals({ enabled = OPEN_TO_REFERRALS_ENABLED, today = () => new Date() }: { enabled?: boolean; today?: () => Date } = {}) {
  useGoalPageTitle("adminOpenReferrals");
  const { isSignedIn, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const search = useSearch();
  const [initial] = useState(() => initialFromSearch(search, today()));
  const [startDate, setStartDate] = useState(initial.startDate);
  const [selected, setSelected] = useState<number[]>(initial.companyIds);
  const [applied, setApplied] = useState<Applied | null>(initial.query ? { query: initial.query, attempt: 0 } : null);
  const [formError, setFormError] = useState<string | null>(null);
  const online = useOnline();
  const live = enabled && Boolean(isSignedIn);
  const companies = useQuery({
    queryKey: ["admin", "open-referrals", "companies"], enabled: live, retry: adminRetry,
    queryFn: async () => (await adminRequest("/api/admin/companies", adminCompanyListResponseSchema, fetchToken, "We could not load the directory companies.")).companies,
  });
  const metrics = useQuery({
    queryKey: ["admin", "open-referrals", "metrics", applied?.query.startAt, applied?.query.endExclusive, applied?.attempt, applied?.query.companyIds.join(",")],
    enabled: live && online && Boolean(applied) && companies.isSuccess,
    retry: adminRetry, gcTime: 0, staleTime: 0,
    queryFn: () => {
      if (!applied) throw new Error("No report query is selected.");
      const params = new URLSearchParams({ startAt: applied.query.startAt, endExclusive: applied.query.endExclusive, companyIds: applied.query.companyIds.join(",") });
      return adminRequest(`/api/admin/open-referrals/metrics?${params.toString()}`, openReferralMetricsReportSchema, fetchToken, "We could not load the pilot metrics.");
    },
  });
  const denied = companies.error instanceof AdminAccessError || metrics.error instanceof AdminAccessError;
  const period = periodFromStartDate(startDate);
  const endCopy = period ? `Ends ${period.endExclusive.slice(0, 10)} 00:00 UTC (end excluded).` : "Choose a valid UTC start date.";

  const toggle = (id: number) => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : current.length >= 5 ? current : [...current, id]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!period) { setFormError("Choose a valid UTC start date."); return; }
    if (selected.length < 1 || selected.length > 5) { setFormError("Choose 1 to 5 directory companies."); return; }
    const ids = Array.from(new Set(selected)).sort((left, right) => left - right);
    const parsed = openReferralMetricsQuerySchema.safeParse({ ...period, companyIds: ids });
    if (!parsed.success) { setFormError("Choose a 14-day UTC period and 1 to 5 directory companies."); return; }
    setFormError(null);
    setApplied(previous => ({ query: parsed.data, attempt: (previous?.attempt ?? -1) + 1 }));
    if (typeof window !== "undefined") window.history.replaceState(null, "", `/admin/open-referrals?start=${startDate}&companies=${ids.join(",")}`);
  };

  const heading = <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={BODY} />;
  if (!enabled) {
    return (
      <AdminGoalFrame screen="admin-open-referrals-off" current="/admin/open-referrals">
        {heading}
        <GoalEmptyState title="Open to referrals is turned off." body="Pilot metrics stay off until OPEN-release turns the feature on." />
      </AdminGoalFrame>
    );
  }
  if (!isSignedIn) {
    return (
      <AdminGoalFrame screen="admin-open-referrals-sign-in" current="/admin/open-referrals">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Sign in with the designated administrator account. Pilot metrics are never shown to other accounts." />
        <GoalNextStep>
          <GoalButton variant="primary" className="mt-3" onClick={() => openSignIn()}>Sign in</GoalButton>
        </GoalNextStep>
      </AdminGoalFrame>
    );
  }
  if (denied) {
    return (
      <AdminGoalFrame screen="admin-open-referrals-forbidden" current="/admin/open-referrals">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Pilot metrics are never shown to other accounts." />
        <section role="alert" className={CARD}>
          <p className="text-g-label text-g-ink">{ADMIN_ACCESS_MESSAGE}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Sign in with the designated administrator account.</p>
        </section>
      </AdminGoalFrame>
    );
  }
  const nextReason = !applied
    ? "Choose a 14-day UTC period and 1 to 5 directory companies, then load metrics."
    : !online
      ? "You're offline. Reconnect before loading metrics."
      : metrics.error
        ? "The report failed to load. Load metrics again to retry; nothing is shown as zero."
        : "The report shows a supplied snapshot; check every gap and missing source before deciding.";
  return (
    <AdminGoalFrame screen="admin-open-referrals" current="/admin/open-referrals">
      {heading}
      {companies.isPending ? (
        <div role="status"><p className="text-g-meta text-g-ink-2">Loading directory companies…</p><GoalSkeletonRows density="queue" count={2} className="px-0" /></div>
      ) : null}
      {!companies.isPending && companies.error ? (
        <GoalErrorState className="border border-g-hairline px-5" title={companies.error.message} body="No report can be loaded until the company list loads." retry={{ label: "Try again", onClick: () => void companies.refetch() }} />
      ) : null}
      {companies.data ? (
        <>
          <form onSubmit={submit} className="grid gap-4" noValidate>
            <div className="grid gap-4 gdesk:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
              <label className="block text-g-label text-g-ink">Period start (UTC)
                <input className={FIELD} type="date" name="openReferralsStart" value={startDate} onChange={event => setStartDate(event.target.value)} required />
              </label>
              <p className="self-end text-g-meta text-g-ink-2">{endCopy}</p>
            </div>
            <fieldset>
              <legend className="text-g-label text-g-ink">Companies (1 to 5)</legend>
              <p className="mt-1 text-g-meta text-g-ink-2">Pick the directory companies whose pilot numbers you want to see.</p>
              <div className="mt-2 grid gap-2 gdesk:grid-cols-2">
                {companies.data.map(company => {
                  const checked = selected.includes(company.id);
                  return (
                    <label key={company.id} className="flex min-h-11 items-center gap-2 text-g-body text-g-ink">
                      <input type="checkbox" name="open-referral-company" value={company.id} checked={checked} disabled={!checked && selected.length >= 5} onChange={() => toggle(company.id)} className="size-4 accent-g-ink" />
                      <span>{`${company.name} (#${company.id})`}</span>
                    </label>
                  );
                })}
              </div>
              {selected.length >= 5 ? <p className="mt-2 text-g-meta text-g-ink-3">Five companies selected — the maximum.</p> : null}
            </fieldset>
            {formError ? <p role="alert" className="text-g-meta text-g-ink">{formError}</p> : null}
            <GoalNextStep reason={nextReason}><GoalButton type="submit" variant="primary" className="mt-3" busy={metrics.isFetching} busyLabel="Loading metrics…">Load metrics</GoalButton></GoalNextStep>
          </form>
          {!applied ? <GoalEmptyState className="mt-6 border border-g-hairline" title="No report loaded yet." body="Choose a 14-day UTC period and 1 to 5 directory companies, then load metrics." /> : null}
          {applied && !online ? (
            <div role="alert" className="mt-6 border border-g-hairline px-5 py-4 text-g-meta text-g-ink-2">
              <p>You're offline. Pilot metrics cannot load until you reconnect.</p>
              <GoalButton variant="outline" className="mt-3" onClick={() => void metrics.refetch()}>Try again</GoalButton>
            </div>
          ) : null}
          {applied && online && metrics.isPending ? (
            <div role="status" className="mt-6"><p className="text-g-meta text-g-ink-2">Loading pilot metrics…</p><GoalSkeletonRows density="queue" count={3} className="px-0" /></div>
          ) : null}
          {applied && online && metrics.error && !(metrics.error instanceof AdminAccessError) ? (
            <GoalErrorState className="mt-6 border border-g-hairline" title={metrics.error.message} body="Nothing is shown as zero while the report failed to load." retry={{ label: "Try again", onClick: () => setApplied(previous => previous ? { ...previous, attempt: previous.attempt + 1 } : previous) }} />
          ) : null}
          {applied && online && metrics.data ? <ReportView report={metrics.data} companies={companies.data} /> : null}
        </>
      ) : null}
    </AdminGoalFrame>
  );
}

export default function GoalAdminOpenReferralsPage() {
  return <GoalAdminOpenReferrals />;
}
