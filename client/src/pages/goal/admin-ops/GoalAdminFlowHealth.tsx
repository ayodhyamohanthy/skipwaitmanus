// Goal /admin/flow-health (D-048-p3-admin-ops). Re-check reloads every aggregate
// report on the page. Domain review (D-490 A1) has its own read and action.
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, UsersRound } from "lucide-react";
import { useAuth } from "@/_core/auth";
import { adminKeys } from "@/components/admin/adminApi";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { useAdminCompanyResponseTime } from "@/lib/companyResponseTimeApi";
import { DRAWER_COUNTER_STEPS, type ActivationFunnel, type ActivationFunnelStep } from "@shared/activationFunnel";
import { COMPANY_RESPONSE_TIME_ENABLED } from "@shared/companyResponseTime";
import { PLAN_FAMILY } from "@shared/planFamily";
import { EMPTY_BANDED_REVENUE, EMPTY_EMPLOYER_REVENUE, loadFlowHealth } from "./adminOpsApi";
import { OpsMetric, OpsNote, OpsPanel, OpsTable, formatRevenueTotal, number } from "./goalOpsParts";
import { GoalFlowBaselinePanel } from "./GoalFlowBaselinePanel";
import { COMPANY_REFERRAL_DEMAND_KEY, CompanyReferralDemandPanel } from "./CompanyReferralDemandPanel";
import { GoalResponseTimePanel } from "./GoalResponseTimePanel";
import { GoalSignupAttributionPanel } from "./GoalSignupAttributionPanel";
import { UnmatchedCompanyDomains } from "./UnmatchedCompanyDomains";
import { AdminGoalFrame, AdminGoalHeading } from "../admin/AdminGoalFrame";
import { GoalReachPanel, useReachReport } from "./GoalReachPanel";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "See where the referral flow needs work." } as const;
const BODY = "Requests, claims, decisions and company corridors without verified coverage. No candidate documents, request text, OTPs, or employee identities appear here.";
// ADMIN-revenue-banded (D-604): plain-word labels for the banded revenue panel.
const bandedKindLabel = (kind: string) => kind === "plan" ? "plan purchases" : kind === "referral" ? "extra-referral purchases" : `${kind} purchases`;
const bandedPlanLabel = (planId: string) => PLAN_FAMILY.find(plan => plan.id === planId)?.label ?? planId;
// ADMIN-revenue-employer: plain-word labels for the employer unlock-credit packs; no price is retyped.
const employerPackLabel = (pack: string) => pack === "starter" ? "Starter pack" : pack === "growth" ? "Growth pack" : pack === "scale" ? "Scale pack" : pack;
// D-937: plain-word labels for the closed visit source/device labels. "direct" never means "typed the URL".
const VISIT_SOURCE_LABELS: Readonly<Record<string, string>> = { direct: "Direct (no referrer)", internal: "Internal", search: "Search", social: "Social", referral: "Referral", unknown: "Unknown" };
const VISIT_DEVICE_LABELS: Readonly<Record<string, string>> = { desktop: "Desktop", mobile: "Mobile", tablet: "Tablet", unknown: "Unknown" };
// D-1365: plain-word labels for the four self-reported drawer counter steps.
const DRAWER_STEP_LABELS: Readonly<Record<string, string>> = { search_executed: "Searches run", ask_drawer_opened: "Ask drawer opened (search or company page)", ask_drafted_from_search: "Drafts saved (search, company page or /ask)", demand_saved: "Refer me here saves" };

function RequestConversion({ conversion }: { conversion: ActivationFunnel["requestConversion"] }) {
  if (!conversion) return <p className="mt-4 text-g-meta text-g-ink-2">Request conversion by account is unavailable.</p>;
  const { sendingAccounts, signedInAccounts, conversionPct } = conversion;
  return (
    <div className="mt-4 max-w-2xl">
      <p className="text-g-label text-g-ink tabular-nums">
        {conversionPct === null ? "No observed sign-ins were linked to a seeker account." : (
          <>{number(sendingAccounts)} of {number(signedInAccounts)} observed signed-in account{signedInAccounts === 1 ? "" : "s"} sent a request <GoalNum>({conversionPct}%)</GoalNum>.</>
        )}
      </p>
      <p className="mt-1 text-g-meta text-g-ink-2">We count each linked seeker account once. A request must come at or after its first observed sign-in. Coverage may be partial because only sign-ins inside the last 30 days are observed, and a sign-in event without an account id (email-only or anonymous) counts in Signed in but cannot be matched to a request.</p>
    </div>
  );
}

function stepRate(step: ActivationFunnelStep) {
  if (!step.measured) return "Not measured server-side";
  // Older reports divided sign-ins by previews and requests by sign-ins.
  if (step.key === "sign_in" || step.key === "request_sent" || step.conversionPct === null) return "—";
  return `${step.conversionPct}%`;
}

// ADMIN-funnel-drawer-counters (D-1365): the four self-reported drawer counter steps, counts
// only. An absent or null read means not measured (older payload or failed read), never zero.
function DrawerCounterSteps({ counts }: { counts: ActivationFunnel["drawerCounts"] }) {
  const rows: Array<Array<string | number>> = counts
    ? counts.steps.map(step => [DRAWER_STEP_LABELS[step.key] ?? step.key, String(step.count)])
    : DRAWER_COUNTER_STEPS.map(key => [DRAWER_STEP_LABELS[key] ?? key, "Not measured"]);
  return (
    <div className="mt-4">
      <h3 className="text-g-label text-g-ink">Searches, drawer opens and drafts saved</h3>
      <OpsTable label="Searches, drawer opens and drafts saved" head={["Step", "Count"]} rows={rows} />
      <p className="mt-2 text-g-meta text-g-ink-2">Searches run counts each admitted search once: searches on /api/search and first-page searches on /api/jobs/results (continuation pages and the bare /jobs browse are not counted). Ask drawer opened is browser-reported whenever the shared ask drawer opens on search results or a company page, and Drafts saved whenever the shared composer's Save draft succeeds in that drawer or on /ask, so a missed report is not counted. Refer me here saves is browser-reported whenever the Refer me here control saves a first wish, so a replay or failure is not counted. Counts only — no person or query text.</p>
    </div>
  );
}

export default function GoalAdminFlowHealth() {
  useGoalPageTitle("adminFlowHealth");
  const { isLoaded, isSignedIn, userId, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const signupFetching = useIsFetching({ queryKey: ["admin-signup-attribution"] });
  const domainsFetching = useIsFetching({ queryKey: [...adminKeys.companies, "unmatched-domains"] });
  const demandFetching = useIsFetching({ queryKey: COMPANY_REFERRAL_DEMAND_KEY });
  const reach = useReachReport();
  const report = useQuery({ queryKey: ["admin-flow-health", userId], enabled: Boolean(isLoaded && isSignedIn) && reach.online, retry: false, queryFn: () => loadFlowHealth(fetchToken) });
  // D-438 is on (shared/companyResponseTime.ts:5, COMPANY_RESPONSE_TIME_ENABLED = true); its own read never hides or replaces the baseline above on failure.
  const responseTime = useAdminCompanyResponseTime();

  // ADMIN-auth-loading-gate: isLoaded is false while trpc.auth.me is in flight; wait rather
  // than claiming the visitor is signed out (the Live QA reads the prompt as signed_out).
  if (!isLoaded) {
    return (
      <AdminGoalFrame screen="admin-flow-health-loading">
        <p role="status" className="text-g-meta text-g-ink-2">Checking your sign-in…</p>
        <GoalSkeletonRows density="company" count={3} className="mt-4 px-0" />
      </AdminGoalFrame>
    );
  }

  if (!isSignedIn) {
    return (
      <AdminGoalFrame screen="admin-flow-health-sign-in">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Sign in with the designated administrator account to view aggregate referral performance and privacy-safe coverage gaps." />
        <GoalNextStep>
          {/* SignInButton renders its own <button>; wrapping GoalButton in it nests buttons. */}
          <GoalButton variant="primary" className="mt-3" onClick={() => openSignIn()}>Sign in</GoalButton>
        </GoalNextStep>
      </AdminGoalFrame>
    );
  }

  const health = report.data?.health;
  // ADMIN-coverage-gaps-full-list (D-11000000001): every uncovered company when the answer carries the full
  // list; an older answer falls back to its top-12 slice and keeps the D-820 note.
  const coverageGapRows = health?.coverageGapsAll ?? health?.coverageGaps ?? [];
  // ADMIN-supply-reward-share (D-457 (3)(c), D-473 (e)): absent or null means not measured, never zero.
  const supplyRewardShare = health?.supplyRewardShare ?? null;
  const revenue = report.data?.revenue;
  const banded = revenue?.banded ?? EMPTY_BANDED_REVENUE;
  const hasBanded = banded.totalsByCurrency.length > 0 || banded.byKind.length > 0 || banded.byPlan.length > 0;
  const employer = revenue?.employer ?? EMPTY_EMPLOYER_REVENUE;
  const hasEmployer = employer.totalsByCurrency.length > 0 || employer.byPack.length > 0;
  const recheck = () => {
    void report.refetch();
    if (reach.enabled && reach.online) void reach.query.refetch();
    if (COMPANY_RESPONSE_TIME_ENABLED) void responseTime.refetch();
    void queryClient.invalidateQueries({ queryKey: ["admin-signup-attribution"] });
    void queryClient.invalidateQueries({ queryKey: [...adminKeys.companies, "unmatched-domains"] });
    // Re-check refreshes the wish-demand ranking only when it loaded; an errored panel retries with its own button.
    void queryClient.invalidateQueries({ queryKey: COMPANY_REFERRAL_DEMAND_KEY, predicate: query => query.state.status === "success" });
  };

  return (
    <AdminGoalFrame screen="admin-flow-health">
      <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={BODY} />

      <GoalNextStep reason="Nothing here changes a request or a payment. Re-check pulls the same aggregates again, so the picture is current before you act on it.">
        <GoalButton variant="primary" className="mt-3" disabledReason={reach.online ? undefined : "Reconnect to re-check the flow."} busy={report.isFetching || (reach.enabled && reach.query.isFetching) || (COMPANY_RESPONSE_TIME_ENABLED && responseTime.isFetching) || signupFetching > 0 || domainsFetching > 0 || demandFetching > 0} busyLabel="Re-checking…" onClick={recheck}>Re-check the flow</GoalButton>
      </GoalNextStep>

      {!reach.online ? (
        <p role="status" className="mt-6 text-g-meta text-g-ink">You’re offline. Figures will refresh when you reconnect.</p>
      ) : report.error ? (
        <GoalErrorState className="mt-6" title={report.error.message} body="No figures are shown as zero while the flow health failed to load." retry={{ label: "Try again", onClick: recheck }} />
      ) : report.isPending ? (
        <div className="mt-6 border border-g-hairline bg-g-surface py-4"><GoalSkeletonRows density="company" count={5} /></div>
      ) : health && revenue ? (
        <>
          <section aria-label="Referral funnel" className="mt-6 grid gap-4 gdesk:grid-cols-4">
            <OpsMetric label="Requests created" value={String(health.funnel.requestsCreated)} detail="Private Job Seeker requests routed." />
            <OpsMetric label="Requests claimed" value={String(health.funnel.requestsClaimed)} detail="A verified employee chose to review." />
            <OpsMetric label="Decisions recorded" value={String(health.funnel.decisionsRecorded)} detail="Accepted, passed or declined, factually recorded." />
            <OpsMetric label="Waiting for coverage" value={String(health.funnel.waitingForCoverage)} detail="Pending requests not yet visible to a referrer: waiting for a company with an available verified employee, or held because the seeker had no credit when one was found." />
          </section>
          <p className="mt-3">
            {health.funnel.waitingForCoverage > 0
              ? <GoalStatus status="waiting" label={`${health.funnel.waitingForCoverage} waiting for coverage`} />
              : <GoalStatus status="accepted" label="No request waiting for coverage" />}
          </p>

          {health.activationFunnel ? (
            <OpsPanel
              className="mt-5 max-gdesk:[&_table]:min-w-0 max-gdesk:[&_tr>:not(:last-child)]:pr-2 max-gdesk:[&_td_.g-num]:whitespace-normal!"
              title="Activation funnel"
              subtitle={`Last ${health.activationFunnel.windowDays} days, counted from existing server rows and auth events. Counts only — no person, address or request text. Visit counts valid job-link previews; drafted counts signed-in accounts that saved an ask draft in the window.`}
            >
              {report.isFetching ? (
                <GoalSkeletonRows density="company" count={5} />
              ) : (
                <>
                  {health.activationFunnel.steps.every(step => !step.measured || step.count === 0) ? (
                    <OpsNote>No sign-in or request was recorded in this window yet. Nothing here is estimated or filled in.</OpsNote>
                  ) : (
                    <>
                      <RequestConversion conversion={health.activationFunnel.requestConversion} />
                      <OpsTable
                        label="Activation funnel"
                        head={["Step", "Count", "Conversion"]}
                        rows={health.activationFunnel.steps.map(step => [
                          step.label,
                          step.measured && step.count !== null ? String(step.count) : "Not measured",
                          stepRate(step),
                        ])}
                      />
                      <p className="mt-2 text-g-meta text-g-ink-2">The “Drafted a request” percentage is a share of the “Signed in” count. From “Seen” onward, each percentage is a share of the previous request step.</p>
                      {health.activationFunnel.visitCounts ? (
                        <div className="mt-4">
                          <h3 className="text-g-label text-g-ink">Valid job-link previews by source and device</h3>
                          <p className="mt-1 text-g-meta text-g-ink-2">Total {health.activationFunnel.visitCounts.total} valid preview call{health.activationFunnel.visitCounts.total === 1 ? "" : "s"} in the last {health.activationFunnel.windowDays} days.</p>
                          <OpsTable
                            label="Valid job-link previews by source"
                            head={["Source", "Previews"]}
                            rows={health.activationFunnel.visitCounts.bySource.map(row => [VISIT_SOURCE_LABELS[row.source] ?? row.source, row.count])}
                          />
                          <OpsTable
                            label="Valid job-link previews by device"
                            head={["Device", "Previews"]}
                            rows={health.activationFunnel.visitCounts.byDevice.map(row => [VISIT_DEVICE_LABELS[row.device] ?? row.device, row.count])}
                          />
                          <p className="mt-2 text-g-meta text-g-ink-2">Counts valid job-link preview calls that reach the server, not people or page views: one person pasting three links counts three times, a cached preview answer may not reach the server, and a landing page view that never previews a link is not counted. Source is a browser-computed closed label; in-app and privacy-stripped browsers send no referrer and land in direct or unknown (direct never means typed the URL), and a missing or invalid label is not counted. Device comes from the request user agent; an absent or unrecognised agent is unknown and obvious crawlers are dropped. A useful product signal, not audited analytics.</p>
                        </div>
                      ) : null}
                    </>
                  )}
                  <DrawerCounterSteps counts={health.activationFunnel.drawerCounts} />
                </>
              )}
            </OpsPanel>
          ) : null}

          {health.signInCodes ? (
            <OpsPanel
              className="mt-5"
              title="Sign-in code step"
              subtitle={`Last ${health.signInCodes.windowDays} days, counted from the auth events already recorded. Counts only — no address, code or link.`}
            >
              <div className="mt-4 grid gap-4 gdesk:grid-cols-4">
                <OpsMetric label="Codes sent" value={String(health.signInCodes.sent)} detail="Every successful code email." />
                <OpsMetric label="Resends" value={String(health.signInCodes.resent)} detail="Another send while the last code was live." />
                <OpsMetric label="Codes verified" value={String(health.signInCodes.verified)} detail="Successful code checks." />
                <OpsMetric
                  label="Finished the step"
                  value={health.signInCodes.completionPct === null ? "—" : `${health.signInCodes.completionPct}%`}
                  detail={`${health.signInCodes.peopleFinished} of ${health.signInCodes.peopleSent} people who were sent a code.`}
                />
              </div>
            </OpsPanel>
          ) : null}

          <GoalSignupAttributionPanel key={`signup-attribution-${userId}`} className="mt-5" />

          <UnmatchedCompanyDomains key={`unmatched-domains-${userId}`} />

          <GoalFlowBaselinePanel baseline={report.data?.baseline ?? null} />

          <CompanyReferralDemandPanel key={`company-referral-demand-${userId}`} className="mt-5" />

          {COMPANY_RESPONSE_TIME_ENABLED ? (
            <GoalResponseTimePanel className="mt-5" status={responseTime.isError ? "error" : responseTime.data ? "ready" : "loading"} report={responseTime.isError ? null : responseTime.data ?? null} />
          ) : null}

          <OpsPanel className="mt-5" icon={BarChart3} title="Plan and credit-pack payments" subtitle="Fulfilled banded plan and extra-referral purchases, legacy credit-pack payments and employer unlock-credit payments, in the currency each checkout was billed in. Banded refunds and parked employer refunds are reconciled in the daily money check.">
            {hasBanded || hasEmployer || revenue.totalsByCurrency.length > 0 || revenue.byProvider.length > 0 ? (
              <>
                {hasBanded ? (
                  <div className="mt-4">
                    <h3 className="text-g-label text-g-ink">Banded plans and extra referrals</h3>
                    {banded.byKind.length ? (
                      <div className="mt-3 grid gap-4 gdesk:grid-cols-3">
                        {banded.byKind.map(row => (
                          <OpsMetric
                            key={`${row.kind}-${row.currency}`}
                            label={`${row.currency} ${bandedKindLabel(row.kind)}`}
                            value={formatRevenueTotal(row.totalAmount, row.currency)}
                            detail={`${row.count} purchase${row.count === 1 ? "" : "s"}`}
                          />
                        ))}
                      </div>
                    ) : null}
                    {banded.byPlan.length ? (
                      <OpsTable
                        className="mt-6"
                        label="Banded plan purchases by plan"
                        head={["Plan", "Currency", "Settled", "Purchases"]}
                        rows={banded.byPlan.map(row => [bandedPlanLabel(row.planId), row.currency, formatRevenueTotal(row.totalAmount, row.currency), row.count])}
                      />
                    ) : null}
                  </div>
                ) : <OpsNote>No banded plan or extra-referral purchases recorded yet</OpsNote>}
                {revenue.totalsByCurrency.length > 0 || revenue.byProvider.length > 0 ? (
                  <div className="mt-6">
                    <h3 className="text-g-label text-g-ink">Legacy credit-pack payments</h3>
                    {revenue.totalsByCurrency.length ? (
                      <div className="mt-3 grid gap-4 gdesk:grid-cols-3">
                        {revenue.totalsByCurrency.map(total => <OpsMetric key={total.currency} label={`${total.currency} settled`} value={formatRevenueTotal(total.totalAmount, total.currency)} detail={`${total.count} payment${total.count === 1 ? "" : "s"}`} />)}
                      </div>
                    ) : <OpsNote>No legacy credit-pack payments recorded yet</OpsNote>}
                    {revenue.byProvider.length ? (
                      <OpsTable
                        className="mt-6"
                        label="Credit-pack payments by provider"
                        head={["Provider", "Currency", "Settled", "Payments"]}
                        rows={revenue.byProvider.map(row => [row.provider, row.currency, formatRevenueTotal(row.totalAmount, row.currency), row.count])}
                      />
                    ) : null}
                  </div>
                ) : <OpsNote>No legacy credit-pack payments recorded yet</OpsNote>}
                {hasEmployer ? (
                  <div className="mt-6">
                    <h3 className="text-g-label text-g-ink">Employer unlock-credit payments</h3>
                    {employer.totalsByCurrency.length ? (
                      <div className="mt-3 grid gap-4 gdesk:grid-cols-3">
                        {employer.totalsByCurrency.map(total => <OpsMetric key={total.currency} label={`${total.currency} settled`} value={formatRevenueTotal(total.totalAmount, total.currency)} detail={`${total.count} payment${total.count === 1 ? "" : "s"}`} />)}
                      </div>
                    ) : null}
                    {employer.byPack.length ? (
                      <OpsTable
                        className="mt-6"
                        label="Employer unlock-credit payments by pack"
                        head={["Pack", "Currency", "Settled", "Payments"]}
                        rows={employer.byPack.map(row => [employerPackLabel(row.pack), row.currency, formatRevenueTotal(row.totalAmount, row.currency), row.count])}
                      />
                    ) : null}
                    {employer.refundedTotalByCurrency.length ? (
                      <div className="mt-4">
                        <p className="text-g-meta text-g-ink-2">Recorded employer refunds (the refunded amount on each credited fulfillment); parked refunds are reconciled in the daily money check.</p>
                        <ul className="mt-1 grid gap-1">
                          {employer.refundedTotalByCurrency.map(row => (
                            <li key={row.currency}><GoalStatus status="expired" label={`Refunded ${formatRevenueTotal(row.totalAmount, row.currency)} · ${row.count} payment${row.count === 1 ? "" : "s"}`} /></li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : <OpsNote>No employer unlock-credit payments recorded yet</OpsNote>}
              </>
            ) : <OpsNote>No revenue recorded yet</OpsNote>}
            {revenue.refundedTotalByCurrency.length ? (
              <div className="mt-4">
                <p className="text-g-meta text-g-ink-2">Legacy credit-pack refunds only; banded refunds are reconciled in the daily money check and employer refunds are listed with the employer payments above.</p>
                <ul className="mt-1 grid gap-1">
                  {revenue.refundedTotalByCurrency.map(row => (
                    <li key={row.currency}><GoalStatus status="expired" label={`Refunded ${formatRevenueTotal(row.totalAmount, row.currency)} · ${row.count} payment${row.count === 1 ? "" : "s"}`} /></li>
                  ))}
                </ul>
              </div>
            ) : null}
          </OpsPanel>

          <OpsPanel className="mt-5" title="Supply-reward guardrail" subtitle={supplyRewardShare ? `Current UTC month ${supplyRewardShare.monthKey}. Counts only — no person, domain or id.` : "Current UTC month. Counts only — no person, domain or id."}>
            {supplyRewardShare ? (
              <>
                <div className="mt-4 grid gap-4 gdesk:grid-cols-3">
                  <OpsMetric label="Supply-reward sends" value={String(supplyRewardShare.supplyRewardSends)} detail="Extra referral requests paid with a supply reward." />
                  <OpsMetric label="Paid extra-referral sends" value={String(supplyRewardShare.paidExtraSends)} detail="Extra referral requests paid with a purchase." />
                  <OpsMetric
                    label="Reward share of paid sends"
                    value={supplyRewardShare.ratio === null ? "Not computable" : `${Math.round(supplyRewardShare.ratio * 1000) / 10}%`}
                    detail={supplyRewardShare.ratio === null ? "No paid extra-referral sends this month." : "Reward sends divided by paid extra-referral sends."}
                  />
                </div>
                <p className="mt-3 text-g-label text-g-ink">
                  {supplyRewardShare.exceedsTenPercent
                    ? "Reward sends exceeded 10% of paid extra-referral sends this month: the switch goes back for review (D-457)."
                    : "Inside the 10% guardrail: reward sends are at or under 10% of paid extra-referral sends this month."}
                </p>
              </>
            ) : (
              <OpsNote>Not measured for this month: no supply-reward share is in this answer. This is not zero.</OpsNote>
            )}
            <p className="mt-2 text-g-meta text-g-ink-2">Counts are sends, from the ledger; a month with no paid extra-referral sends with a reward send counts as over.</p>
          </OpsPanel>

          <div className="mt-5 grid gap-5 gdesk:grid-cols-[1.2fr_.8fr]">
            <OpsPanel icon={UsersRound} title="Company coverage gaps" subtitle="Use this to improve liquidity with a careful, company-specific invitation—not a broadcast or contact scrape.">
              {coverageGapRows.length ? (
                <>
                  <OpsTable label="Company coverage gaps" head={["Company corridor", "Private requests waiting"]} rows={coverageGapRows.map(gap => [gap.companyDomain, gap.waitingRequests])} />
                  {health.coverageGapsSummary && health.coverageGapsSummary.totalCompanies > coverageGapRows.length ? (
                    <p className="mt-2 text-g-meta text-g-ink-2">Showing the top {coverageGapRows.length} of {health.coverageGapsSummary.totalCompanies} uncovered companies by waiting requests.</p>
                  ) : null}
                </>
              ) : (
                <OpsNote>No uncovered pending company corridors are currently recorded. This does not reveal individual employee availability.</OpsNote>
              )}
            </OpsPanel>
            <OpsPanel title="Instrumentation health" subtitle={health.instrumentation.windowDays ? `Signal quality behind the numbers above. Last ${health.instrumentation.windowDays} days.` : "Signal quality behind the numbers above."}>
              <div className="mt-4 grid gap-3">
                <OpsMetric label="Secure document uploads recorded" value={String(health.instrumentation.uploadedDocuments)} />
                <OpsMetric label="Recent denied or failed metadata events" value={String(health.instrumentation.recordedFailures)} />
                {health.instrumentation.moneyRequestsDetected !== undefined ? <OpsMetric label="Chat money requests flagged" value={String(health.instrumentation.moneyRequestsDetected)} /> : null}
              </div>
              <GoalButton asChild variant="outline" className="mt-4 w-full">
                <a href="/admin/activity">Inspect activity metadata</a>
              </GoalButton>
            </OpsPanel>
          </div>

          <p className="mt-4 text-g-meta text-g-ink-3">Privacy boundary: metrics are aggregated. Company gaps show only the need for coverage—not the people behind a request.</p>
        </>
      ) : null}
      {reach.enabled && reach.online ? <GoalReachPanel state={reach} onRetry={recheck} /> : null}
    </AdminGoalFrame>
  );
}
