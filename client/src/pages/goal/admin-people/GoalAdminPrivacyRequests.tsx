// Goal /admin/privacy-requests (D-048-p3-admin-people): the same people goal
// line at operational density. Guardrail 1 (D-048-admin.md §4): starting a
// review keeps the kit page's exact server call and body - POST
// /api/admin/privacy-requests/:id/review with { status: "in_review" } plus the
// typed note only when the admin typed one - and completion stays unavailable
// here, because no control on this page may record an erasure as done
// (server/privateReferralRoutes.ts:1683 refuses it). Names and emails come from
// the server's rows only; nothing is fabricated. A failed start re-reads the
// queue before it says anything: "unchanged" only when the server's row shows
// it, and the typed note stays in the field either way (PR 1205).
// PRIVACY-erasure-workflow (D-436): with ERASURE_COMPLETION_ENABLED on, an
// in-review request instead offers one audited "Complete erasure" (after an
// identity check is confirmed), shows each recorded step's state from the
// server's step log, names a failed step and offers the retry. Off, this page
// is exactly as before.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ERASURE_COMPLETION_ENABLED, ERASURE_FAILURE_COPY, erasureStepViews, parseErasureResolution, privacyDeclineRequestSchema, privacyReviewResponseSchema, type ErasureLog, type ErasureStepState } from "@shared/privacyErasure";
import { ERASURE_RECOVERY_ACTION_COPY, erasureRecoveryCompletionResponseSchema, type ErasureRecoveryAdminView } from "@shared/privacyErasureRecovery";
import { SignInButton, useAuth } from "@/_core/auth";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { ADMIN_ACCESS_MESSAGE, ADMIN_NETWORK_ERROR, AdminAccessError, adminRequest, adminRetry, type TokenSource } from "@/components/admin/adminApi";
import type { GoalStatusValue } from "@/components/goal/GoalStatus";
import { usePersistFn } from "@/hooks/usePersistFn";
import { cn } from "@/lib/utils";
import { AdminGoalFrame, AdminGoalHeading } from "../admin/AdminGoalFrame";
import { adminPeopleKeys, adminPeoplePaths, adminPeoplePost, asSentence, privacyRequestsResponseSchema, privacyReviewOutcome, privacyStatus, requestedOn, requesterLabelOf, rereadOrNull, stamp, type PrivacyRequestRow } from "./adminPeopleData";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Act on people requests." } as const;
const BODY = "Start deletion reviews deliberately. Completion is disabled until a real erasure workflow verifies every resource step and any approved retained-data exception.";
const BLOCKED = "Completion is blocked until a verified erasure workflow records every resource step and any approved retained-data exception.";
const LOAD_FALLBACK = "We could not load privacy requests";
const UPDATE_FALLBACK = "We could not update this request";
const RECOVERED = "The review was started. Its confirmation was lost, so this page re-read the request.";
const DECLINE_COPY = "Declining closes the request and leaves the account in place. The person can ask again later.";
const DECLINE_FALLBACK = "We could not decline this request";
const DECLINE_RECOVERED = "The request was declined. Its confirmation was lost, so this page re-read the request.";
const ERASE_BODY = "Complete each reviewed deletion in one audited action. Every step is recorded; payment, refund and credit records stay, without the person's name or email.";
const ERASE_REASON = "Completing runs every step in order and records each one. A step that fails keeps the request in review and can be retried.";
const ERASE_FALLBACK = "We could not run this erasure";
const ERASE_CONFIRM = "I checked that this request came from the account holder, and the account should be erased.";
const STEP_TONE: Record<ErasureStepState, { status: GoalStatusValue; label: string }> = {
  done: { status: "referred", label: "Done" },
  not_needed: { status: "withdrawn", label: "Nothing to remove" },
  failed: { status: "expired", label: "Failed" },
  pending: { status: "waiting", label: "Not started" },
};

/** The completion call reads a refusal's own words: the founder refusal is a 403 that is not the access gate. */
async function postErasure(requestId: number, getToken: TokenSource): Promise<ReturnType<typeof erasureRecoveryCompletionResponseSchema.parse>> {
  const token = await getToken();
  let response: Response;
  try {
    response = await fetch(`/api/admin/privacy-requests/${requestId}/review`, { method: "POST", credentials: "include", headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" }, body: JSON.stringify({ status: "completed" }) });
  } catch {
    throw new Error(ADMIN_NETWORK_ERROR);
  }
  const payload: unknown = await response.json().catch(() => null);
  const message = payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" && payload.error ? payload.error : null;
  if (response.status === 401 || (response.status === 403 && (!message || /administrator access/i.test(message)))) throw new AdminAccessError(ADMIN_ACCESS_MESSAGE);
  if (!response.ok) throw new Error(message ?? ERASE_FALLBACK);
  const parsed = erasureRecoveryCompletionResponseSchema.safeParse(payload);
  if (!parsed.success) throw new Error(ERASE_FALLBACK);
  return parsed.data;
}

function ErasureSteps({ log }: { log: ErasureLog | null }) {
  const failedReason = log?.r ? ERASURE_FAILURE_COPY[log.r] : null;
  return (
    <section aria-label="Erasure steps" className="mt-5 border-t border-g-hairline pt-4">
      <h3 className="text-g-label text-g-ink">Erasure steps</h3>
      <ol className="mt-2">
        {erasureStepViews(log).map(step => (
          <li key={step.id} className="flex flex-wrap items-center justify-between gap-x-4 border-b border-g-hairline py-2 last:border-b-0">
            <span className="text-g-meta text-g-ink">{step.label}</span>
            <GoalStatus {...STEP_TONE[step.state]} />
          </li>
        ))}
      </ol>
      {failedReason ? <p role="status" className="mt-3 text-g-meta text-g-ink">{failedReason}</p> : null}
    </section>
  );
}

type ReviewAction = "in_review" | "declined";
type Failure = { request: PrivacyRequestRow; message: string; outcome: "unchanged" | "unknown"; action: ReviewAction };

function RequestQueue({ list, selectedId, loading, error, onRetry, onPick }: { list: PrivacyRequestRow[]; selectedId: number | null; loading: boolean; error: string; onRetry: () => void; onPick: (id: number) => void }) {
  return (
    <section aria-label="Privacy requests" className="min-w-0 border border-g-hairline bg-g-surface">
      {loading ? <GoalSkeletonRows density="queue" count={3} className="py-3" /> : null}
      {!loading && error ? <GoalErrorState title={error} retry={{ label: "Try again", onClick: onRetry }} /> : null}
      {!loading && !error && list.length === 0 ? <GoalEmptyState title="Nothing is waiting for review." body="Deletion requests appear here as account holders submit them." /> : null}
      <ul>
        {list.map(request => (
          <li key={request.id} className="border-b border-g-hairline last:border-b-0">
            <button type="button" aria-current={selectedId === request.id || undefined} onClick={() => onPick(request.id)}
              className={cn("block w-full px-4 py-3 text-left", selectedId === request.id ? "bg-g-surface-hover" : "hover:bg-g-surface-hover")}>
              <GoalStatus {...privacyStatus(request)} />
              <span className="mt-1 block text-g-label text-g-ink">Account deletion review</span>
              <span className="block truncate text-g-meta text-g-ink-2">{requesterLabelOf(request)}</span>
              <span className="block text-g-meta text-g-ink-3">{requestedOn(request.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function GoalAdminPrivacyRequests({ completionEnabled = ERASURE_COMPLETION_ENABLED }: { completionEnabled?: boolean } = {}) {
  useGoalPageTitle("adminPrivacyRequests");
  const { isSignedIn, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [failed, setFailed] = useState<Failure | null>(null);
  const [recovered, setRecovered] = useState<{ id: number; message: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const [eraseFailure, setEraseFailure] = useState<{ requestId: number; message: string } | null>(null);
  const [recoveries, setRecoveries] = useState<Record<number, ErasureRecoveryAdminView>>({});

  const readRequests = async () => (await adminRequest(adminPeoplePaths.privacyRequests, privacyRequestsResponseSchema, fetchToken, LOAD_FALLBACK)).requests;
  const requests = useQuery({ queryKey: adminPeopleKeys.privacyRequests, enabled: Boolean(isSignedIn), retry: adminRetry, queryFn: readRequests });
  // Only the server's row says whether a failed call started the review or declined the request.
  const reconcile = async (request: PrivacyRequestRow, message: string, action: ReviewAction) => {
    const reread = await rereadOrNull(readRequests);
    if (reread) queryClient.setQueryData<PrivacyRequestRow[]>(adminPeopleKeys.privacyRequests, reread);
    const outcome = privacyReviewOutcome(request, reread, action === "declined" ? "declined" : "in_review");
    setRecovered(outcome === "saved" ? { id: request.id, message: action === "declined" ? DECLINE_RECOVERED : RECOVERED } : null);
    setFailed(outcome === "saved" ? null : { request, message, outcome, action });
  };
  const review = useMutation({
    // The review start keeps the kit page's exact call and body: the note goes only when the
    // admin typed one, so a recorded note never re-posts itself unnoticed. A decline carries the
    // required note validated by the shared contract (D-534).
    mutationFn: async ({ request, action, resolution }: { request: PrivacyRequestRow; action: ReviewAction; resolution: string | undefined }) => {
      let body: Record<string, unknown>;
      if (action === "declined") {
        const parsed = privacyDeclineRequestSchema.safeParse({ status: "declined", resolution: resolution ?? "" });
        if (!parsed.success) throw new Error("Add a resolution note before declining this request.");
        body = parsed.data;
      } else {
        body = { status: "in_review", resolution };
      }
      return adminPeoplePost(`/api/admin/privacy-requests/${request.id}/review`, privacyReviewResponseSchema, fetchToken, action === "declined" ? DECLINE_FALLBACK : UPDATE_FALLBACK, body);
    },
    onSuccess: (result, { request }) => {
      queryClient.setQueryData<PrivacyRequestRow[]>(adminPeopleKeys.privacyRequests, rows => (rows ?? []).map(row => row.id === request.id ? { ...row, ...result.request } : row));
      setFailed(null);
      setRecovered(null);
    },
    // The access gate refuses before any write; any other failure is re-read first.
    onError: async (error, { request, action }) => {
      const message = error instanceof Error ? error.message : action === "declined" ? DECLINE_FALLBACK : UPDATE_FALLBACK;
      if (error instanceof AdminAccessError) { setRecovered(null); setFailed({ request, message, outcome: "unchanged", action }); return; }
      await reconcile(request, message, action);
    },
  });

  const erase = useMutation({
    mutationFn: async (request: PrivacyRequestRow) => postErasure(request.id, fetchToken),
    onSuccess: (result, request) => {
      queryClient.setQueryData<PrivacyRequestRow[]>(adminPeopleKeys.privacyRequests, rows => (rows ?? []).map(row => row.id === request.id ? { ...row, status: result.request.status, resolution: result.request.resolution } : row));
      if (result.recovery) { const view = result.recovery; setRecoveries(current => ({ ...current, [request.id]: view })); }
      setEraseFailure(null);
    },
    // Whatever the failure, the server's step log is the truth: re-read it before saying anything.
    onError: async (error, request) => {
      const message = error instanceof Error ? error.message : ERASE_FALLBACK;
      if (!(error instanceof AdminAccessError)) {
        const reread = await rereadOrNull(readRequests);
        if (reread) queryClient.setQueryData<PrivacyRequestRow[]>(adminPeopleKeys.privacyRequests, reread);
      }
      setEraseFailure({ requestId: request.id, message });
    },
  });

  if (!isSignedIn) {
    return (
      <AdminGoalFrame screen="admin-privacy-requests-sign-in">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Sign in with the designated administrator account. Requests and the people behind them stay hidden from other accounts." />
        <GoalNextStep>
          <SignInButton>
            <GoalButton variant="primary" className="mt-3">Sign in</GoalButton>
          </SignInButton>
        </GoalNextStep>
      </AdminGoalFrame>
    );
  }

  if (requests.error instanceof AdminAccessError) {
    return (
      <AdminGoalFrame screen="admin-privacy-requests-forbidden">
        <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body="Privacy requests stay hidden without administrator access." />
        <section role="alert" className="border border-g-hairline bg-g-surface p-5">
          <p className="text-g-label text-g-ink">{ADMIN_ACCESS_MESSAGE}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Sign in with the designated administrator account.</p>
        </section>
      </AdminGoalFrame>
    );
  }

  const list = requests.data ?? [];
  const selected = list.find(request => request.id === selectedId) ?? null;
  const loadError = requests.error ? requests.error.message : "";
  // A loaded, empty queue offers a reload, never a disabled "Choose a request" for a list with nothing in it.
  const queueEmpty = requests.isSuccess && list.length === 0;
  const failure = failed && selected && failed.request.id === selected.id ? failed : null;
  const recorded = parseErasureResolution(selected?.resolution);
  const note = selected ? notes[selected.id] ?? recorded.note : "";
  const typed = selected ? notes[selected.id] : undefined;
  const declineNote = privacyDeclineRequestSchema.safeParse({ status: "declined", resolution: note });
  const closed = Boolean(selected && (selected.status === "completed" || selected.status === "declined"));
  // Completion mode: the switch is on and this request is in review or already completed.
  const erasing = Boolean(completionEnabled && selected && (selected.status === "in_review" || selected.status === "completed"));
  const completed = selected?.status === "completed";
  const eraseError = eraseFailure && selected && eraseFailure.requestId === selected.id ? eraseFailure.message : null;
  const recovery = selected ? recoveries[selected.id] : undefined;

  return (
    <AdminGoalFrame screen="admin-privacy-requests">
      <AdminGoalHeading goalLine={GOAL_PAGE.goalLine} body={completionEnabled ? ERASE_BODY : BODY} />
      <div className="grid gap-6 gdesk:grid-cols-[340px_minmax(0,1fr)]">
        <RequestQueue list={list} selectedId={selectedId} loading={requests.isLoading} error={loadError} onRetry={() => void requests.refetch()} onPick={id => { setSelectedId(id); setFailed(null); setRecovered(null); }} />
        <section aria-live="polite" className="min-w-0 border border-g-hairline bg-g-surface p-5 gdesk:p-6">
          {selected ? (
            <>
              <h2 className="text-g-heading text-g-ink">Account deletion review</h2>
              <p className="mt-1 text-g-meta text-g-ink-2">{requesterLabelOf(selected)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <GoalStatus {...privacyStatus(selected)} />
                <p className="text-g-meta text-g-ink-3">{requestedOn(selected.createdAt)}</p>
                {selected.reviewedAt ? <p className="text-g-meta text-g-ink-3">{`Reviewed ${stamp(selected.reviewedAt)}`}</p> : null}
              </div>
            </>
          ) : (
            <p className="text-g-meta text-g-ink-2" aria-busy={requests.isLoading || undefined}>{requests.isLoading ? "Loading privacy requests…" : loadError ? "No request is shown while the queue failed to load." : "No request is selected."}</p>
          )}
          <div className="mt-6">
            {erasing && selected ? (
              <>
                {recorded.note ? <p className="text-g-meta text-g-ink-2">{`Note: ${recorded.note}`}</p> : null}
                <ErasureSteps log={recorded.log} />
                <div className="mt-6">
                  <GoalNextStep reason={completed ? "This erasure is complete. Its steps and the retained financial records are recorded above." : ERASE_REASON}>
                    {!completed ? (
                      <label className="mt-3 flex items-start gap-2 text-g-meta text-g-ink">
                        <input type="checkbox" className="mt-1" checked={confirmed === selected.id} onChange={event => setConfirmed(event.target.checked ? selected.id : null)} />
                        <span>{ERASE_CONFIRM}</span>
                      </label>
                    ) : null}
                    {eraseError ? <p role="alert" className="mt-3 text-g-meta text-g-ink">{`${asSentence(eraseError)} The steps above are what the server recorded.`}</p> : null}
                    {recovery && recovery.action !== "complete" ? (
                      <p role="status" className="mt-3 text-g-meta text-g-ink">{ERASURE_RECOVERY_ACTION_COPY[recovery.action]}</p>
                    ) : null}
                    <GoalButton
                      variant="primary"
                      className="mt-4"
                      busy={erase.isPending}
                      busyLabel="Erasing…"
                      disabledReason={completed ? "This erasure is complete" : confirmed === selected.id ? undefined : "Confirm the identity check first"}
                      onClick={() => { if (!completed && confirmed === selected.id && !erase.isPending) erase.mutate(selected); }}
                    >
                      {completed ? "Erasure complete" : recorded.log ? "Retry erasure" : "Complete erasure"}
                    </GoalButton>
                  </GoalNextStep>
                </div>
              </>
            ) : (
            <GoalNextStep reason={selected ? "Starting the review records it against this request and its audit trail. Completion stays with a verified erasure workflow, never this page." : queueEmpty ? "Nothing is waiting for a decision right now. Reload to check again." : "Pick a request to read who asked and start its review."}>
              {selected ? (
                <>
                  <label className="mt-3 block text-g-label text-g-ink">Internal resolution note
                    <textarea value={note} maxLength={500} rows={2} placeholder="Record the next step or outcome."
                      onChange={event => setNotes(current => ({ ...current, [selected.id]: event.target.value.slice(0, 500) }))}
                      className="mt-2 block min-h-24 w-full rounded-g-control border border-g-control-edge bg-g-surface p-3 text-g-body text-g-ink placeholder:text-g-ink-3" />
                  </label>
                  <p className="mt-3 text-g-meta text-g-ink-2">{BLOCKED}</p>
                  <p className="mt-1 text-g-meta text-g-ink-2">{DECLINE_COPY}</p>
                  {failure?.outcome === "unchanged" ? <p role="alert" className="mt-3 text-g-meta text-g-ink">{`This request is unchanged — ${failure.message}`}</p> : null}
                  {failure?.outcome === "unknown" ? (
                    <div role="alert" className="mt-3">
                      <p className="text-g-meta text-g-ink">{failure.action === "declined"
                        ? `We could not confirm whether this request was declined. ${asSentence(failure.message)} Check the request before you try again.`
                        : `We could not confirm whether this review started. ${asSentence(failure.message)} Check the request before you start it again.`}</p>
                      <GoalButton size="sm" variant="outline" className="mt-2" busy={checking} busyLabel="Checking…"
                        onClick={() => { setChecking(true); void reconcile(failure.request, failure.message, failure.action).finally(() => setChecking(false)); }}>Check the request again</GoalButton>
                    </div>
                  ) : null}
                  {recovered?.id === selected.id ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">{recovered.message}</p> : null}
                </>
              ) : null}
              {queueEmpty && !selected ? (
                <GoalButton variant="primary" className="mt-4" busy={requests.isFetching} busyLabel="Reloading…" onClick={() => { void requests.refetch(); }}>Reload the queue</GoalButton>
              ) : (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <GoalButton
                  variant="primary"
                  busy={review.isPending && review.variables?.action === "in_review"}
                  busyLabel="Starting…"
                  disabledReason={!selected ? "Choose a request first" : review.isPending && review.variables?.action !== "in_review" ? "Wait for this request to finish" : undefined}
                  onClick={() => { if (selected && !review.isPending) review.mutate({ request: selected, action: "in_review", resolution: typed || undefined }); }}
                >
                  {selected ? "Start review" : "Choose a request"}
                </GoalButton>
                <GoalButton
                  variant="outline"
                  busy={review.isPending && review.variables?.action === "declined"}
                  busyLabel="Declining…"
                  disabledReason={!selected ? "Choose a request first" : closed ? "This request is already closed" : !declineNote.success ? "Add a resolution note before declining" : review.isPending && review.variables?.action !== "declined" ? "Wait for this request to finish" : undefined}
                  onClick={() => { if (selected && !closed && declineNote.success && !review.isPending) review.mutate({ request: selected, action: "declined", resolution: declineNote.data.resolution }); }}
                >
                  Decline request
                </GoalButton>
              </div>
              )}
            </GoalNextStep>
            )}
          </div>
        </section>
      </div>
    </AdminGoalFrame>
  );
}
