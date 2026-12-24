// ALERTS-ui (D-455, D-475): one tap under search results turns this search into a saved job alert. Hidden, with no
// request at all, while ALERTS_DIGEST_ENABLED is false. It names exactly what it saves and any filter an alert
// cannot keep (never a silently narrower or wider search), writes only on the server's word, and a retry replays the
// same idempotency key so a lost reply never saves twice. A search the person already saves is not offered again.
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Bell } from "lucide-react";
import type { WorkMode } from "@shared/jobCatalog";
import { ALERTS_DIGEST_ENABLED, savedJobSearchKey, type SavedJobAlert } from "@shared/seekerJobAlerts";
import { useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { JOB_ALERT_SAVE_ERROR, createSavedJobAlert, fetchSavedJobAlerts, savedJobAlertsKey } from "@/components/alerts/savedJobAlertsApi";

/** The longest query and location an alert stores (shared/seekerJobAlerts.ts searchFields). */
const FIELD_MAX = 120;
const MODE_LABEL = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" } as const;
const CADENCE = "One email a day at most, only when a new job matches.";
const TEXT_LINK = "text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

type SavedSearch = Pick<SavedJobAlert, "query" | "location" | "workMode" | "companySlug">;

export interface SaveSearchFilters {
  query: string;
  location?: string | null;
  workMode?: WorkMode | null;
  /** Filters on screen that an alert does not store, named for the person ("level", "date posted"). */
  omitted?: readonly string[];
}

export type SaveSearchDraft =
  | { ok: true; search: SavedSearch; omitted: string[] }
  | { ok: false; reason: "empty" | "too_long" };

/** The exact alert these filters make, or why there is none. Nothing is cut to fit. */
export function saveSearchDraft({ query, location, workMode, omitted = [] }: SaveSearchFilters): SaveSearchDraft {
  const q = query.trim();
  const place = location?.trim() || null;
  if (q.length < 2) return { ok: false, reason: "empty" };
  if (q.length > FIELD_MAX || (place?.length ?? 0) > FIELD_MAX) return { ok: false, reason: "too_long" };
  const mode = workMode && workMode !== "unknown" ? workMode : null;
  return {
    ok: true,
    search: { query: q, location: place, workMode: mode, companySlug: null },
    omitted: [...omitted, ...(workMode === "unknown" ? ["work mode “unknown”"] : [])],
  };
}

function describe(search: SavedSearch): string {
  return `“${search.query}”${search.location ? ` in ${search.location}` : ""}${search.workMode ? ` · ${MODE_LABEL[search.workMode]}` : ""}`;
}

function omittedLine(omitted: readonly string[]): string {
  const names = omitted.length > 1 ? `${omitted.slice(0, -1).join(", ")} and ${omitted.at(-1)}` : omitted[0];
  return `Your ${names} filter${omitted.length > 1 ? "s are" : " is"} not part of the alert.`;
}

const newKey = () => crypto.randomUUID();

// ALERTS-save-signin-return (D-922): a signed-out tap carries a one-shot `saveAlert=1` marker in the
// sign-in return URL; the signed-in return saves that search once and strips the marker before the
// request, so reload/back never repeats it (the same pattern as PLANS-claim-signin-return, D-776).
const ALERT_SAVE_PARAM = "saveAlert";
const BASE = "https://skipwait.invalid";

/** The same-origin path and query with the one-shot save marker added, keeping every existing param. */
export function alertSaveReturnTo(href: string): string {
  let url: URL;
  try { url = new URL(href, BASE); } catch { url = new URL("/", BASE); }
  const params = new URLSearchParams(url.search);
  params.set(ALERT_SAVE_PARAM, "1");
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}

/** Whether the address carries the one-shot save marker. */
export function readAlertSave(search: string): boolean {
  return new URLSearchParams(search).get(ALERT_SAVE_PARAM) === "1";
}

/** The same-origin path and query with the one-shot save marker removed. */
export function withoutAlertSave(href: string): string {
  let url: URL;
  try { url = new URL(href, BASE); } catch { return "/"; }
  const params = new URLSearchParams(url.search);
  params.delete(ALERT_SAVE_PARAM);
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}

/** Strip the marker from the address bar before the resumed request, so reload/back never repeats it. */
export function stripAlertSaveFromLocation(): void {
  if (typeof window === "undefined") return;
  const next = withoutAlertSave(window.location.href);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.replaceState(window.history.state, "", next);
}

/** The one-shot save marker the page captured before a URL rewrite removed it (ALERTS-jobs-return, D-1164). */
export type AlertSaveResume = {
  readonly searchKey: string;
  readonly onConsumed: () => void;
};

export function SaveSearchAlertButton({ filters, resume }: { filters: SaveSearchFilters; resume?: AlertSaveResume | null }) {
  if (!ALERTS_DIGEST_ENABLED) return null;
  const draft = saveSearchDraft(filters);
  if (!draft.ok) {
    return draft.reason === "too_long"
      ? <p data-testid="save-search-alert" className="mt-4 text-g-meta text-g-ink-2">Searches over {FIELD_MAX} characters can’t be saved as an alert. Shorten it to save one.</p>
      : null;
  }
  return <SaveSearchAlert search={draft.search} omitted={draft.omitted} resume={resume} />;
}

function SaveSearchAlert({ search, omitted, resume }: { search: SavedSearch; omitted: readonly string[]; resume?: AlertSaveResume | null }) {
  const { isSignedIn, userId, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const listKey = savedJobAlertsKey(userId);
  const searchKey = savedJobSearchKey(search);
  // One idempotency key per distinct search: a retry of the same search replays it, a new search gets a new one.
  const keys = useRef(new Map<string, string>());
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const saved = useQuery({ queryKey: listKey, enabled: isSignedIn, retry: false, staleTime: 60_000, queryFn: () => fetchSavedJobAlerts(fetchToken) });
  const already = saved.data?.some(alert => savedJobSearchKey(alert) === searchKey) ?? false;
  // Capture the address before /jobs rewrites it to the canonical search and drops the marker (D-922).
  // A page that kept the marker in memory before that rewrite passes it in as `resume`; Explore mounts with
  // the marker still in the address, so it reads it once at mount.
  const markerAtMount = useRef(typeof window !== "undefined" && readAlertSave(window.location.search)).current;
  const resumed = useRef(false);
  const resumeActive = resume === undefined ? markerAtMount : resume !== null && resume.searchKey === searchKey;

  const save = async () => {
    if (!isSignedIn) { openSignIn({ returnTo: alertSaveReturnTo(`${window.location.pathname}${window.location.search}`) }); return; }
    if (saving) return;
    const idempotencyKey = keys.current.get(searchKey) ?? newKey();
    keys.current.set(searchKey, idempotencyKey);
    setSaving(true);
    setError("");
    try {
      const created = await createSavedJobAlert({ ...search, idempotencyKey }, fetchToken);
      queryClient.setQueryData<SavedJobAlert[]>(listKey, current => (current ? [created, ...current.filter(alert => alert.id !== created.id)] : current));
      setSavedKey(searchKey);
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : JOB_ALERT_SAVE_ERROR);
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (!resumeActive || resumed.current || !isSignedIn || !online || saved.isPending) return;
    resumed.current = true;
    stripAlertSaveFromLocation();
    resume?.onConsumed();
    if (already) return;
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot resume guarded by resumed.current
  }, [resumeActive, isSignedIn, online, saved.isPending, already, resume]);

  if (savedKey === searchKey || already) {
    return (
      <p data-testid="save-search-alert" role="status" className="mt-4 flex flex-wrap items-center gap-x-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
        <span>{savedKey === searchKey ? `Alert saved. ${CADENCE}` : "You already get alerts for this search."}</span>
        <Link href="/alerts" className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}>Manage alerts</Link>
      </p>
    );
  }

  return (
    <div data-testid="save-search-alert" className="mt-4 border-y border-g-hairline py-3">
      <GoalButton variant="outline" leadingIcon={Bell} busy={saving} busyLabel="Saving…"
        disabledReason={online ? undefined : "Connect to save an alert"} onClick={() => { void save(); }}>
        Alert me to new matching jobs
      </GoalButton>
      <p className="mt-2 text-g-meta text-g-ink-2">{isSignedIn ? `Saves ${describe(search)}. ` : `Sign in to save ${describe(search)}. `}{CADENCE}</p>
      {omitted.length ? <p className="mt-1 text-g-meta text-g-ink-3">{omittedLine(omitted)}</p> : null}
      {error ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{error}</p> : null}
    </div>
  );
}
