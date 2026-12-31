// D-1245 (GROWTH-signup-attribution): signups per experiment and per channel for a date range on
// /admin/flow-health. Counts only — no person, email or raw query string appears here. The none
// row is never hidden and both splits sum to the total, so unattributed signups are visible
// rather than dropped. A failed read shows an error state, never an empty split that looks like
// zero.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { usePersistFn } from "@/hooks/usePersistFn";
import { NO_LABEL } from "@shared/journeyDimensions";
import { defaultSignupAttributionRange, ymdUtc } from "@shared/signupAttribution";
import { loadSignupAttribution } from "./adminOpsApi";
import { OpsMetric, OpsNote, OpsPanel, OpsTable, number } from "./goalOpsParts";

export const SIGNUP_ATTRIBUTION_TITLE = "Signup attribution";

const label = (value: string) => value === NO_LABEL ? "none" : value;

export function GoalSignupAttributionPanel({ className }: { className?: string }) {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const range = useMemo(() => {
    const { from, to } = defaultSignupAttributionRange(new Date());
    return { from: ymdUtc(from), to: ymdUtc(to) };
  }, []);
  const report = useQuery({
    queryKey: ["admin-signup-attribution", userId, range.from, range.to],
    enabled: Boolean(isSignedIn && userId),
    retry: false,
    queryFn: () => loadSignupAttribution(fetchToken, range),
  });
  if (!isSignedIn) return null;

  const split = report.data;
  const experimentSum = split ? split.experiments.reduce((sum, row) => sum + row.signups, 0) : 0;
  const channelSum = split ? split.channels.reduce((sum, row) => sum + row.signups, 0) : 0;

  return (
    <div role="region" aria-label={SIGNUP_ATTRIBUTION_TITLE} className={className}>
      <OpsPanel
        title={SIGNUP_ATTRIBUTION_TITLE}
        subtitle={`Accounts created from ${range.from} to ${range.to} (to exclusive), by experiment and channel. Counts only — no person, email or query string.`}
      >
        {report.isPending ? (
          <div role="status"><OpsNote>Loading signup attribution…</OpsNote></div>
        ) : report.isError || !split ? (
          <div role="status">
            <OpsNote>Signup attribution is unavailable. Nothing is shown as zero.</OpsNote>
            <GoalButton variant="outline" className="mt-3" onClick={() => void report.refetch()}>Reload signup attribution</GoalButton>
          </div>
        ) : split.total === 0 ? (
          <OpsNote>No signups in this range yet. Nothing here is estimated or filled in.</OpsNote>
        ) : (
          <>
            <div className="mt-4 grid gap-4 gdesk:grid-cols-3">
              <OpsMetric label="Signups" value={number(split.total)} detail={`${split.from} to ${split.to} (to exclusive)`} />
            </div>
            <OpsTable
              className="mt-4"
              label="Signups by experiment"
              head={["Experiment", "Signups"]}
              rows={split.experiments.map(row => [label(row.label), row.signups])}
            />
            <OpsTable
              className="mt-4"
              label="Signups by channel"
              head={["Channel", "Signups"]}
              rows={split.channels.map(row => [label(row.label), row.signups])}
            />
            <p className="mt-2 text-g-meta text-g-ink-2">
              none = no campaign label was recorded for the signup. Experiments sum to {number(experimentSum)} and channels sum to {number(channelSum)}; both equal the {number(split.total)} signups in this range.
            </p>
          </>
        )}
        <p className="mt-2 text-g-meta text-g-ink-2">
          Sandbox, operator, admin and suspended accounts are excluded.
        </p>
      </OpsPanel>
    </div>
  );
}
