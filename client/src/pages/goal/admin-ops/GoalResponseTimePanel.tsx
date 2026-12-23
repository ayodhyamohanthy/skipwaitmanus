// "First answers after delivery — last 90 days" on /admin/flow-health (D-438,
// SEEKER-wait-ui). Counts, a median and a share only: no person, company or
// request reaches this view. Two cohorts are labelled apart on purpose. The
// answered cohort gives the median first answer; the matured cohort gives the
// share answered within 72 hours over every request visible long enough,
// unanswered ones included, so the share is never taken over answered requests
// alone. The older 28-day baseline panel is separate and unchanged.
import { Timer } from "lucide-react";
import { COMPANY_RESPONSE_TIME_MATURED_HOURS, COMPANY_RESPONSE_TIME_WINDOW_DAYS, type CompanyResponseTimeAdminResponse } from "@shared/companyResponseTime";
import { OpsMetric, OpsNote, OpsPanel, hours, number } from "./goalOpsParts";

export const RESPONSE_TIME_TITLE = `First answers after delivery — last ${COMPANY_RESPONSE_TIME_WINDOW_DAYS} days`;
const SUBTITLE = "From the moment a request reaches verified employees to the first accept or decline. Counts only: no person, company or request appears here.";
const WINDOW = `${COMPANY_RESPONSE_TIME_WINDOW_DAYS} days`;
const MATURED = `${COMPANY_RESPONSE_TIME_MATURED_HOURS} hours`;

const requests = (count: number) => `${number(count)} request${count === 1 ? "" : "s"}`;

function excludedLine(excluded: CompanyResponseTimeAdminResponse["excluded"]): string {
  if (excluded.missingVisibility + excluded.invalidClock + excluded.unresolvedActor === 0) return "Nothing was left out of either cohort.";
  return `Left out of both cohorts: ${number(excluded.missingVisibility)} with no delivery time, ${number(excluded.invalidClock)} with an impossible clock, ${number(excluded.unresolvedActor)} whose deciding person could not be resolved.`;
}

export function GoalResponseTimePanel({ status, report, className }: { status: "loading" | "error" | "ready"; report: CompanyResponseTimeAdminResponse | null; className?: string }) {
  const ready = status === "ready" && report !== null;
  return (
    <div role="region" aria-label={RESPONSE_TIME_TITLE} aria-busy={status === "loading" || undefined} className={className}>
      <OpsPanel icon={Timer} title={RESPONSE_TIME_TITLE} subtitle={SUBTITLE}>
        {status === "loading" ? (
          <OpsNote>Loading first-answer figures…</OpsNote>
        ) : !ready ? (
          // An error, or a ready state with nothing to read: unknown, never an old or zero figure.
          <div role="status"><OpsNote>First-answer figures are unavailable. Nothing is shown as zero. Use Re-check the flow to try again.</OpsNote></div>
        ) : (
          <>
            <div className="mt-4 grid gap-4 gdesk:grid-cols-2">
              <OpsMetric
                label="Median first answer"
                value={hours(report.answered.medianHours)}
                detail={report.answered.sampleSize === 0
                  ? `No first answer in the last ${WINDOW} yet.`
                  : `Answered cohort: ${requests(report.answered.sampleSize)} whose first accept or decline came in the last ${WINDOW}.`}
              />
              <OpsMetric
                label={`Answered within ${MATURED}`}
                value={report.matured.shareWithin72Hours === null ? "—" : `${number(Math.round(report.matured.shareWithin72Hours * 100))}%`}
                detail={report.matured.visibleRequests === 0
                  ? `No request has been with employees for ${MATURED} in this window yet.`
                  : `Matured cohort: ${number(report.matured.answeredWithin72Hours)} of ${requests(report.matured.visibleRequests)} that first reached employees ${MATURED} to ${WINDOW} ago. Unanswered requests are counted.`}
              />
            </div>
            <p className="mt-3 text-g-meta text-g-ink-2">The two figures use different requests, so neither can be derived from the other. An answer may be an accept or a decline; waiting for a first employee is outside this clock.</p>
            <p className="mt-1 text-g-meta text-g-ink-3">{excludedLine(report.excluded)}</p>
          </>
        )}
      </OpsPanel>
    </div>
  );
}
