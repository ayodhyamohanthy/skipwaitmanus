// ALERTS-ui (D-455, D-475): saved job searches on /alerts, beside the watched companies. Hidden, with no request at
// all, while ALERTS_DIGEST_ENABLED is false. Searches are created from search results (SaveSearchAlertButton); here a
// person sees what each one watches and its state, and pauses, resumes or deletes it. A row changes only after the
// server confirms; a failed load is never shown as an empty list.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Trash2 } from "lucide-react";
import { ALERTS_DIGEST_ENABLED, type SavedJobAlert } from "@shared/seekerJobAlerts";
import { GoalEmptyState, GoalErrorState, GoalIconButton, GoalListSection, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { useCompanyDirectory } from "@/lib/companyDirectory";
import { timeAgo } from "@/pages/goal/alerts/notifications";
import {
  JOB_ALERT_REMOVE_ERROR, JOB_ALERT_UPDATE_ERROR, JOB_ALERTS_LOAD_ERROR,
  deleteSavedJobAlert, fetchSavedJobAlerts, savedJobAlertsKey, setSavedJobAlertPaused, type TokenSource,
} from "./savedJobAlertsApi";

const MODE_LABEL = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" } as const;
const OFFLINE_REASON = "Connect to change alerts";

function lastEmail(value: string): string {
  const ago = timeAgo(value);
  return ago === "Just now" ? "Last email just now" : ago === "Yesterday" ? "Last email yesterday" : `Last email ${ago} ago`;
}

/** "Bengaluru · Remote · at Kestrel Labs · Paused": every filter the alert keeps, then its state. */
export function savedJobAlertMeta(alert: SavedJobAlert, companyName: string | null): string {
  const state = alert.paused ? "Paused" : alert.lastSentAt ? lastEmail(alert.lastSentAt) : "Watching for new jobs";
  return [alert.location ?? "Any location", alert.workMode ? MODE_LABEL[alert.workMode] : null, companyName ? `at ${companyName}` : null, state]
    .filter(Boolean).join(" · ");
}

export function SavedJobAlerts(props: { userId: string | null; getToken: TokenSource }) {
  return ALERTS_DIGEST_ENABLED ? <SavedJobAlertList {...props} /> : null;
}

function SavedJobAlertList({ userId, getToken }: { userId: string | null; getToken: TokenSource }) {
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const listKey = savedJobAlertsKey(userId);
  const alerts = useQuery({ queryKey: listKey, retry: false, queryFn: () => fetchSavedJobAlerts(getToken) });
  const directory = useCompanyDirectory({ enabled: Boolean(alerts.data?.some(alert => alert.companySlug)) });
  const [busyIds, setBusyIds] = useState<readonly number[]>([]);
  const [rowError, setRowError] = useState("");

  const updateList = (change: (current: SavedJobAlert[]) => SavedJobAlert[]) =>
    queryClient.setQueryData<SavedJobAlert[]>(listKey, current => (current ? change(current) : current));
  const companyName = (slug: string | null) =>
    slug ? directory.data?.companies.find(company => company.slug === slug)?.name ?? slug : null;

  const run = async (alert: SavedJobAlert, action: () => Promise<void>, fallback: string) => {
    if (busyIds.includes(alert.id) || !online) return;
    setBusyIds(current => [...current, alert.id]);
    setRowError("");
    try { await action(); } catch (reason) { setRowError(reason instanceof Error && reason.message ? reason.message : fallback); }
    finally { setBusyIds(current => current.filter(id => id !== alert.id)); }
  };
  const togglePaused = (alert: SavedJobAlert) => run(alert, async () => {
    const updated = await setSavedJobAlertPaused(alert.id, !alert.paused, getToken);
    updateList(current => current.map(item => (item.id === updated.id ? updated : item)));
  }, JOB_ALERT_UPDATE_ERROR);
  const remove = (alert: SavedJobAlert) => run(alert, async () => {
    const removed = await deleteSavedJobAlert(alert.id, getToken);
    updateList(current => current.filter(item => item.id !== removed));
  }, JOB_ALERT_REMOVE_ERROR);

  if (alerts.isPending && alerts.isFetching) {
    return <div role="status" aria-label="Loading saved job searches"><GoalSkeletonRows density="company" count={2} className="mt-2" /></div>;
  }
  if (alerts.isError || !alerts.data) {
    return <GoalErrorState title={alerts.error?.message || JOB_ALERTS_LOAD_ERROR} body="Your saved searches are kept. This is not an empty list."
      retry={{ label: "Try again", onClick: () => { void alerts.refetch(); } }} />;
  }
  if (alerts.data.length === 0) {
    return <GoalEmptyState title="No saved job searches yet." body="Search a job title, then tap Alert me to new matching jobs. One email a day at most, only when a new job matches."
      action={{ label: "Search jobs", href: "/jobs" }} />;
  }
  return (
    <div data-testid="saved-job-alerts">
      {rowError ? <p role="alert" className="px-3 pt-3 text-g-meta text-g-ink">{rowError}</p> : null}
      <GoalListSection label="Saved job searches" count={alerts.data.length}>
        {alerts.data.map(alert => {
          const busy = busyIds.includes(alert.id);
          const reason = !online ? OFFLINE_REASON : busy ? "Updating this alert…" : undefined;
          return (
            <li key={alert.id} className="flex items-center gap-2 rounded-g-tile px-3 py-2">
              <span aria-hidden="true" className={`size-(--g-dot) shrink-0 rounded-full ${alert.paused ? "border-[1.5px] border-g-control-edge" : "bg-g-ink"}`} />
              <span className="min-w-0 flex-1">
                <span className="block break-words text-g-label text-g-ink">{alert.query}</span>
                <span className="block break-words text-g-meta text-g-ink-2">{savedJobAlertMeta(alert, companyName(alert.companySlug))}</span>
              </span>
              <GoalIconButton icon={alert.paused ? BellOff : Bell} disabledReason={reason}
                aria-label={`${alert.paused ? "Resume" : "Pause"} alert for ${alert.query}`} onClick={() => { void togglePaused(alert); }} />
              <GoalIconButton icon={Trash2} disabledReason={reason}
                aria-label={`Delete alert for ${alert.query}`} onClick={() => { void remove(alert); }} />
            </li>
          );
        })}
      </GoalListSection>
    </div>
  );
}
