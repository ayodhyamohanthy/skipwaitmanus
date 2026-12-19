import { Bell, BellOff, Plus, Search, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FREE_ALERT_LIMIT, type SeekerAlert } from "@shared/alerts";
import { GoalButton, GoalCompanyMark, GoalErrorState, GoalField, GoalFieldError, GoalIconButton, GoalTextInput, useOnlineStatus } from "@/components/goal";
import { findCompanyByDomain, useCompanyDirectory, type PublicCompany } from "@/lib/companyDirectory";
import { ALERT_REMOVE_ERROR, ALERT_SAVE_ERROR, ALERT_UPDATE_ERROR, createSeekerAlert, deleteSeekerAlert, fetchSeekerAlerts, setSeekerAlertPaused, type TokenSource } from "./seekerAlertsApi";

/** Goal company mark from the watched domain: "merkle.com" -> "M", "tata-consultancy.com" -> "TC". */
export function domainInitials(domain: string): string {
  const label = domain.split(".")[0] ?? "";
  return label.split(/[-_]/).filter(Boolean).slice(0, 2).map(part => part.charAt(0)).join("").toUpperCase() || "?";
}

/** Directory name and initials for a watched domain ("skipwait.me" -> skipwait.me, SW); the domain itself otherwise. */
export function alertIdentity(companyDomain: string, companies: readonly PublicCompany[]): { name: string; mark: string } {
  const listed = findCompanyByDomain(companies, companyDomain);
  return listed ? { name: listed.name, mark: listed.initials } : { name: companyDomain, mark: domainInitials(companyDomain) };
}

function alertStatus(alert: SeekerAlert): string {
  if (alert.paused) return "Paused";
  return alert.notifiedAt ? "Notified — door open" : "Watching · instant";
}

const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

// The note states only the Free cap (D-219: the retired plan names name nothing that is sold).
const CAP_NOTE = `Free: ${FREE_ALERT_LIMIT} alerts`;
const OFFLINE_REASON = "Connect to change alerts";

/**
 * Goal Saved alerts tab (/alerts, Saved view) on the real watch backend
 * (/api/seeker-alerts). A watch is a company domain; the first verified
 * referrer who enrolls there notifies every unpaused watcher once. Rows only
 * change after the server confirms; the Free cap is enforced server-side and
 * its message is shown as-is, under the static plan footnote. Writes are
 * blocked while offline with a Goal disabledReason, keeping any typed domain.
 */
export function SavedAlerts({ userId, getToken }: { userId: string | null; getToken: TokenSource }) {
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const inputId = useId();
  const formErrorId = "saved-alert-error";
  const listKey = ["alerts", "saved", userId ?? "session"] as const;
  const alerts = useQuery({ queryKey: listKey, retry: false, queryFn: () => fetchSeekerAlerts(getToken) });
  // Names are display-only: while the public directory loads, or if it fails, a row keeps its watched domain.
  const directory = useCompanyDirectory({ enabled: Boolean(alerts.data?.length) });
  const directoryCompanies = directory.data?.companies ?? [];
  const [adding, setAdding] = useState(false);
  const [domain, setDomain] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [rowError, setRowError] = useState("");
  const [busyIds, setBusyIds] = useState<readonly number[]>([]);

  const updateList = (change: (current: SeekerAlert[]) => SeekerAlert[]) =>
    queryClient.setQueryData<SeekerAlert[]>(listKey, current => (current ? change(current) : current));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const companyDomain = domain.trim();
    if (!companyDomain || saving || !online) return;
    setSaving(true);
    setFormError("");
    try {
      const created = await createSeekerAlert(companyDomain, getToken);
      updateList(current => [created, ...current.filter(item => item.id !== created.id)]);
      setDomain("");
      setAdding(false);
    } catch (reason) {
      setFormError(messageOf(reason, ALERT_SAVE_ERROR));
    } finally { setSaving(false); }
  };

  const runRowAction = async (alert: SeekerAlert, action: () => Promise<void>, fallback: string) => {
    if (busyIds.includes(alert.id) || !online) return;
    setBusyIds(current => [...current, alert.id]);
    setRowError("");
    try { await action(); } catch (reason) { setRowError(messageOf(reason, fallback)); }
    finally { setBusyIds(current => current.filter(id => id !== alert.id)); }
  };

  const togglePaused = (alert: SeekerAlert) => runRowAction(alert, async () => {
    const result = await setSeekerAlertPaused(alert.id, !alert.paused, getToken);
    updateList(current => current.map(item => (item.id === result.id ? { ...item, paused: result.paused } : item)));
  }, ALERT_UPDATE_ERROR);

  const remove = (alert: SeekerAlert) => runRowAction(alert, async () => {
    const removedId = await deleteSeekerAlert(alert.id, getToken);
    updateList(current => current.filter(item => item.id !== removedId));
  }, ALERT_REMOVE_ERROR);

  const cancel = () => { setAdding(false); setDomain(""); setFormError(""); };
  const loading = alerts.isFetching && !alerts.data;
  const loadError = alerts.isError && !alerts.isFetching ? alerts.error.message : "";
  const list = alerts.data;
  const saveReason = !online ? OFFLINE_REASON : !domain.trim() ? "Enter a company domain" : undefined;

  return (
    <div className="mt-4 space-y-3" data-skipwait-saved-alerts="live">
      {loading ? (
        <p role="status" className="px-3 py-2 text-g-meta text-g-ink-3">Loading your saved alerts…</p>
      ) : null}
      {loadError ? (
        <GoalErrorState title={loadError} retry={{ label: "Try again", onClick: () => { void alerts.refetch(); } }} />
      ) : null}
      {rowError ? <p role="alert" className="mx-3 rounded-g-tile border border-g-hairline px-3 py-2 text-g-meta text-g-ink">{rowError}</p> : null}

      {list && list.length === 0 ? (
        <section data-testid="saved-alert-empty" className="rounded-g-tile border border-g-hairline px-4 py-6 text-center">
          <Search aria-hidden="true" className="mx-auto mb-3 size-6 text-g-ink-3" strokeWidth={1.75} />
          <h2 className="text-g-label text-g-ink">Get told when a door opens.</h2>
          <p className="mt-1 text-g-meta text-g-ink-2">Pick a company. We&apos;ll alert you when a verified referrer there becomes available.</p>
        </section>
      ) : null}

      {list && list.length > 0 ? (
        <ul className="grid grid-cols-1 gap-0.5" aria-label="Watched companies">
          {list.map(alert => {
            const busy = busyIds.includes(alert.id);
            const company = alertIdentity(alert.companyDomain, directoryCompanies);
            const reason = !online ? OFFLINE_REASON : busy ? "Updating this alert…" : undefined;
            return (
              <li key={alert.id} data-testid="saved-alert-row" className="flex items-center gap-3 rounded-g-tile px-3 py-2">
                <span data-testid="saved-alert-mark" className="shrink-0"><GoalCompanyMark initials={company.mark} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-g-label text-g-ink">{company.name}</span>
                  <span className="flex items-center gap-1.5 text-g-meta text-g-ink-2">
                    <span aria-hidden="true" data-testid="saved-alert-status-dot" className={`size-(--g-dot) shrink-0 rounded-full ${alert.paused ? "border-[1.5px] border-g-control-edge" : "bg-g-ink"}`} />
                    <span>{alertStatus(alert)}</span>
                  </span>
                </span>
                <GoalIconButton icon={alert.paused ? BellOff : Bell} disabledReason={reason}
                  aria-label={alert.paused ? `Resume alert for ${company.name}` : `Pause alert for ${company.name}`} onClick={() => { void togglePaused(alert); }} />
                <GoalIconButton icon={Trash2} disabledReason={reason}
                  aria-label={`Delete alert for ${company.name}`} onClick={() => { void remove(alert); }} />
              </li>
            );
          })}
        </ul>
      ) : null}

      {list && adding ? (
        <section data-testid="saved-alert-form" className="rounded-g-tile border border-g-hairline p-4">
          <form onSubmit={event => { void submit(event); }} noValidate>
            <GoalField label="Company domain" htmlFor={inputId}>
              <GoalTextInput id={inputId} value={domain} invalid={Boolean(formError)} describedBy={formError ? formErrorId : undefined}
                placeholder="acme.com" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus
                onChange={event => setDomain(event.target.value)} />
            </GoalField>
            {formError ? <div className="mt-2"><GoalFieldError id={formErrorId} role="alert">{formError}</GoalFieldError></div> : null}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <GoalButton type="button" variant="ghost" onClick={cancel}>Cancel</GoalButton>
              <GoalButton type="submit" variant="primary" busy={saving} busyLabel="Saving…" disabledReason={saving ? undefined : saveReason}>Save alert</GoalButton>
            </div>
          </form>
        </section>
      ) : null}
      {list && !adding ? <GoalButton variant="outline" className="w-full" leadingIcon={Plus} onClick={() => setAdding(true)}>New alert</GoalButton> : null}
      {list ? <p className="px-3 text-center text-g-meta text-g-ink-3">{CAP_NOTE}</p> : null}
    </div>
  );
}
