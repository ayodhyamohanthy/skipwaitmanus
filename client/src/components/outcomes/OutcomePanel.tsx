// OUTCOME-ui (D-426): independent private outcome reports in both moved
// conversation variants. Off means no render and no fetch; on, the server
// decides eligibility and the seeker alone controls company-count consent.
// Never renders a primary black commit: each conversation keeps its own one.
import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalNum, GoalSheet, useOnlineStatus } from "@/components/goal";
import { usePersistFn } from "@/hooks/usePersistFn";
import { trackClarityEvent } from "@/lib/clarity";
import { formatDayTime } from "@/lib/displayPrefs";
import { notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import {
  REFERRAL_OUTCOMES_ENABLED, type ReferralOutcomeWrite, type ReferralOutcomeWriteResult,
} from "@shared/referralOutcomes";
import { OUTCOME_COPY, OUTCOME_LABEL, OUTCOME_VALUES, publicCountsLabel, type OutcomeValue } from "./outcomeCopy";
import { readRequestOutcomes, writeRequestOutcome, type OutcomeFailure, type OutcomeReadResult } from "./outcomesApi";

export type OutcomeViewer = "seeker" | "referrer";
export type OutcomePanelProps = { requestId: number; viewer: OutcomeViewer; companyName?: string | null };
const OUTCOME_KEY = "referral-outcome";

function newOperationId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID().toLowerCase();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Renders nothing while the shared switch is off, with no hooks or requests. */
export function OutcomePanel(props: OutcomePanelProps) {
  if (!REFERRAL_OUTCOMES_ENABLED) return null;
  return <SignedInOutcomeGate {...props} />;
}

/** Remounts the active panel on account change and unmounts it on sign-out, clearing its private cache. */
function SignedInOutcomeGate(props: OutcomePanelProps) {
  const { isSignedIn, userId } = useAuth();
  if (!isSignedIn) return null;
  return <ActiveOutcomePanel key={`${userId ?? "account"}:${props.requestId}`} {...props} />;
}

function ActiveOutcomePanel({ requestId, viewer, companyName }: OutcomePanelProps) {
  const { isSignedIn, userId, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const headingId = useId();
  const accountKey = isSignedIn ? userId ?? null : null;
  const queryKey = [OUTCOME_KEY, accountKey, requestId] as const;
  const query = useQuery<OutcomeReadResult>({
    queryKey,
    enabled: Boolean(isSignedIn) && online && Number.isInteger(requestId) && requestId > 0,
    queryFn: () => readRequestOutcomes(requestId, fetchToken),
    retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: true,
  });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingExisting, setEditingExisting] = useState(false);
  const [draftValue, setDraftValue] = useState<OutcomeValue | null>(null);
  const [share, setShare] = useState(false);
  const [include, setInclude] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [panelError, setPanelError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [stepUp, setStepUp] = useState(false);
  const [conflictRevision, setConflictRevision] = useState<number | null>(null);
  const operationRef = useRef<{ bodyKey: string; operationId: string } | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Sign-out, account switch or another request clears the private form, operation and query cache.
  useEffect(() => {
    setSheetOpen(false); setEditingExisting(false); setDraftValue(null); setShare(false); setInclude(false);
    setFormError(""); setPanelError(""); setConfirmRemove(false); setStepUp(false); setConflictRevision(null);
    operationRef.current = null;
    return () => { queryClient.removeQueries({ queryKey: [OUTCOME_KEY] }); };
  }, [accountKey, requestId, queryClient]);

  const data = query.data;
  const state = data?.ok ? data.state : null;
  const own = state?.own ?? null;
  const partner = state?.partner ?? null;
  const canReport = state?.canReport === true;
  const failure = data && !data.ok ? data : null;
  const shownRevision = state?.revision ?? 0;
  const company = companyName?.trim() || "the company";

  useEffect(() => {
    if (failure?.code === "work_email_code_required") { setStepUp(true); notifyWorkEmailCodeRequired(); }
  }, [failure?.code]);
  useEffect(() => {
    if (conflictRevision !== null && state !== null && state.revision >= conflictRevision) setConflictRevision(null);
  }, [conflictRevision, state]);

  if (!isSignedIn) return null;
  if (stepUp || failure?.code === "work_email_code_required") {
    return (
      <section aria-labelledby={headingId} data-testid="outcome-panel" data-state="step-up" className="mt-6 border-t border-g-hairline pt-4">
        <h2 id={headingId} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{OUTCOME_COPY.heading}</h2>
        <p role="status" className="mt-2 text-pretty text-g-meta text-g-ink-2">{OUTCOME_COPY.stepUp}</p>
        <Link href="/queue" className="mt-2 inline-flex min-h-11 items-center text-g-meta font-medium text-g-ink underline underline-offset-2">{OUTCOME_COPY.stepUpLink}</Link>
      </section>
    );
  }
  if (failure?.code === "not_available") return null;
  if (!online && !data) {
    return (
      <section aria-labelledby={headingId} data-testid="outcome-panel" data-state="offline" className="mt-6 border-t border-g-hairline pt-4">
        <h2 id={headingId} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{OUTCOME_COPY.heading}</h2>
        <p role="status" className="mt-2 text-g-meta text-g-ink-2">{OUTCOME_COPY.offlineLoad}</p>
      </section>
    );
  }
  if (query.isError || failure) {
    const message = failure?.code === "rate_limited" ? OUTCOME_COPY.rateLimited(failure.retryAfterSeconds)
      : failure?.code === "sign_in_required" ? OUTCOME_COPY.signInAgain
      : failure?.code === "invalid_response" ? OUTCOME_COPY.invalidReport : OUTCOME_COPY.loadFailed;
    return (
      <section aria-labelledby={headingId} data-testid="outcome-panel" data-state="error" className="mt-6 border-t border-g-hairline pt-4">
        <h2 id={headingId} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{OUTCOME_COPY.heading}</h2>
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-g-meta text-g-ink-2">
          <span>{message}</span>
          {failure?.code === "sign_in_required" ? (
            <GoalButton size="xs" variant="ghost" onClick={() => { if (typeof openSignIn === "function") openSignIn(); }}>Sign in</GoalButton>
          ) : (
            <GoalButton size="xs" variant="ghost" busy={query.isFetching} busyLabel="Trying again…" onClick={() => { void query.refetch(); }}>Try again</GoalButton>
          )}
        </div>
      </section>
    );
  }
  if (query.isPending) {
    return (
      <section aria-labelledby={headingId} data-testid="outcome-panel" data-state="loading" className="mt-6 border-t border-g-hairline pt-4">
        <h2 id={headingId} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{OUTCOME_COPY.heading}</h2>
        <p role="status" className="mt-2 text-g-meta text-g-ink-2">{OUTCOME_COPY.loading}</p>
      </section>
    );
  }
  if (!state || (!canReport && !own && !partner)) return null;

  const openSheet = () => {
    setDraftValue(own?.value ?? null);
    setShare(own?.shareWithPartner ?? false);
    setInclude(viewer === "seeker" && own ? own.includeInCompanyCounts : false);
    setEditingExisting(Boolean(own));
    setFormError(""); setPanelError(""); setConfirmRemove(false); operationRef.current = null;
    setSheetOpen(true);
    trackClarityEvent("referral_outcome.opened");
  };
  const closeSheet = () => {
    if (busy) return;
    setSheetOpen(false); setFormError("");
  };
  const operationFor = (bodyKey: string): string => {
    if (operationRef.current?.bodyKey === bodyKey) return operationRef.current.operationId;
    const operationId = newOperationId();
    operationRef.current = { bodyKey, operationId };
    return operationId;
  };

  const describeFailure = (outcome: OutcomeFailure, surface: "sheet" | "panel") => {
    const setError = surface === "sheet" ? setFormError : setPanelError;
    switch (outcome.code) {
      case "revision_conflict":
        setConflictRevision(outcome.revision ?? null);
        setError(OUTCOME_COPY.conflict);
        void query.refetch();
        break;
      case "operation_conflict":
        operationRef.current = null;
        setError(OUTCOME_COPY.operationConflict);
        break;
      case "not_referred":
        setError(OUTCOME_COPY.notReferred);
        void query.refetch();
        break;
      case "work_email_code_required":
        setSheetOpen(false); setConfirmRemove(false); setStepUp(true); notifyWorkEmailCodeRequired();
        break;
      case "rate_limited":
        setError(OUTCOME_COPY.rateLimited(outcome.retryAfterSeconds));
        break;
      case "sign_in_required":
        setSheetOpen(false); setFormError(""); setPanelError(OUTCOME_COPY.signInAgain);
        break;
      case "not_available":
        setSheetOpen(false); setFormError(""); setPanelError(OUTCOME_COPY.unavailableForRequest);
        break;
      default:
        setError(OUTCOME_COPY.unconfirmed);
    }
  };

  const applyWrite = (result: ReferralOutcomeWriteResult, removed: boolean) => {
    if (result.revision >= shownRevision) {
      queryClient.setQueryData<OutcomeReadResult>(queryKey, current => current?.ok ? {
        ok: true,
        state: { ...current.state, own: result.report, revision: Math.max(current.state.revision, result.revision) },
      } : current);
    }
    operationRef.current = null;
    setConflictRevision(null);
    setSheetOpen(false);
    setConfirmRemove(false);
    setFormError(""); setPanelError("");
    if (!result.replayed) trackClarityEvent(removed ? "referral_outcome.removed" : "referral_outcome.saved");
    void query.refetch();
  };

  const save = async () => {
    if (!state || busy || !online || draftValue === null) return;
    setBusy(true); setFormError("");
    const expectedRevision = conflictRevision ?? state.revision;
    const includeInCompanyCounts = viewer === "seeker" && draftValue !== "no_news" ? include : false;
    const bodyKey = JSON.stringify({ kind: "save", requestId, expectedRevision, value: draftValue, shareWithPartner: share, includeInCompanyCounts });
    const input: ReferralOutcomeWrite = {
      operationId: operationFor(bodyKey), expectedRevision, value: draftValue,
      shareWithPartner: share, includeInCompanyCounts,
    };
    const result = await writeRequestOutcome(requestId, input, fetchToken);
    if (!mounted.current) return;
    setBusy(false);
    if (result.ok) { applyWrite(result.result, false); return; }
    describeFailure(result, "sheet");
  };

  const remove = async () => {
    if (!state || busy || !online) return;
    setBusy(true); setFormError(""); setPanelError("");
    const expectedRevision = conflictRevision ?? state.revision;
    const bodyKey = JSON.stringify({ kind: "remove", requestId, expectedRevision });
    const input: ReferralOutcomeWrite = {
      operationId: operationFor(bodyKey), expectedRevision, value: null, shareWithPartner: false, includeInCompanyCounts: false,
    };
    const result = await writeRequestOutcome(requestId, input, fetchToken);
    if (!mounted.current) return;
    setBusy(false);
    if (result.ok) { applyWrite(result.result, true); return; }
    setConfirmRemove(false);
    describeFailure(result, "panel");
  };

  const includeChecked = viewer === "seeker" && draftValue !== "no_news" && include;
  return (
    <section aria-labelledby={headingId} data-testid="outcome-panel" data-state="ready" className="mt-6 border-t border-g-hairline pt-4">
      <h2 id={headingId} className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{OUTCOME_COPY.heading}</h2>
      <p className="mt-2 text-pretty text-g-meta text-g-ink-2">{OUTCOME_COPY.intro}</p>

      {partner ? (
        <div data-testid="outcome-partner" className="mt-3">
          <p className="text-g-label text-g-ink">{OUTCOME_COPY.partner}</p>
          <p className="mt-1 text-g-body text-g-ink">
            {OUTCOME_LABEL[partner.value]} · <GoalNum>{formatDayTime(partner.updatedAt)}</GoalNum>
          </p>
        </div>
      ) : null}

      {own ? (
        <div data-testid="outcome-own" className="mt-3">
          <p className="text-g-label text-g-ink">{OUTCOME_COPY.own}</p>
          <p className="mt-1 text-g-body text-g-ink">
            {OUTCOME_LABEL[own.value]} · <GoalNum>{formatDayTime(own.updatedAt)}</GoalNum>
          </p>
          <p className="mt-1 text-g-meta text-g-ink-3">
            {own.shareWithPartner ? OUTCOME_COPY.sharedPrivate.shared : OUTCOME_COPY.sharedPrivate.private}
            {viewer === "seeker" ? ` · ${own.includeInCompanyCounts ? OUTCOME_COPY.publicStatus.included : OUTCOME_COPY.publicStatus.excluded}` : null}
          </p>
        </div>
      ) : <p className="mt-3 text-g-meta text-g-ink-2">{OUTCOME_COPY.empty}</p>}

      {panelError ? <p role="alert" className="mt-2 text-g-meta text-g-ink">{panelError}</p> : null}

      {canReport ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {own ? (
            <>
              <GoalButton variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={openSheet}>{OUTCOME_COPY.correct}</GoalButton>
              <GoalButton variant="ghost" size="sm" onClick={() => { setPanelError(""); setConfirmRemove(true); }}>{OUTCOME_COPY.remove}</GoalButton>
            </>
          ) : <GoalButton variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={openSheet}>{OUTCOME_COPY.record}</GoalButton>}
        </div>
      ) : null}

      {confirmRemove && own && canReport ? (
        <div role="group" aria-label="Remove your outcome update" className="mt-3 border border-g-hairline p-3">
          <p className="text-g-label text-g-ink">{OUTCOME_COPY.removeQuestion}</p>
          <p className="mt-1 text-pretty text-g-meta text-g-ink-2">{OUTCOME_COPY.removeBody}</p>
          {!online ? <p role="status" className="mt-1 text-g-meta text-g-ink-2">{OUTCOME_COPY.offlineSave}</p> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <GoalButton variant="ghost" size="sm" disabledReason={busy ? "Removing…" : undefined} onClick={() => { setConfirmRemove(false); setPanelError(""); }}>{OUTCOME_COPY.cancel}</GoalButton>
            <GoalButton variant="outline" size="sm" busy={busy} busyLabel="Removing…" disabledReason={!online ? OUTCOME_COPY.offlineSaveReason : undefined} onClick={() => { void remove(); }}>{OUTCOME_COPY.removeConfirm}</GoalButton>
          </div>
        </div>
      ) : null}

      <GoalSheet
        open={sheetOpen}
        onOpenChange={next => { if (next) setSheetOpen(true); else closeSheet(); }}
        title={editingExisting ? OUTCOME_COPY.correctTitle : OUTCOME_COPY.recordTitle}
        description={editingExisting ? OUTCOME_COPY.correctDescription : OUTCOME_COPY.recordDescription}
      >
        <form className="mt-4 grid gap-4" onSubmit={event => { event.preventDefault(); void save(); }}>
          <fieldset>
            <legend className="text-g-label text-g-ink">{OUTCOME_COPY.question}</legend>
            <div className="mt-1">
              {OUTCOME_VALUES.map(option => (
                <label key={option} className="flex min-h-11 items-center gap-3 text-g-body text-g-ink">
                  <input
                    type="radio" name={`outcome-value-${requestId}`} value={option}
                    checked={draftValue === option}
                    onChange={() => { setDraftValue(option); setFormError(""); if (option === "no_news") setInclude(false); }}
                    className="size-4 shrink-0 accent-g-ink"
                  />
                  {OUTCOME_LABEL[option]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-start gap-3 text-g-meta text-g-ink">
            <input type="checkbox" checked={share} onChange={event => { setShare(event.target.checked); setFormError(""); }} className="mt-1 size-4 shrink-0" />
            <span>{OUTCOME_COPY.shareLabel}<span className="mt-0.5 block text-g-ink-2">{OUTCOME_COPY.shareHelp}</span></span>
          </label>
          {viewer === "seeker" ? (
            <label className="flex items-start gap-3 text-g-meta text-g-ink">
              <input
                type="checkbox" checked={includeChecked} disabled={draftValue === "no_news"}
                onChange={event => { setInclude(event.target.checked); setFormError(""); }}
                className="mt-1 size-4 shrink-0"
              />
              <span>{publicCountsLabel(company)}<span className="mt-0.5 block text-g-ink-2">{OUTCOME_COPY.publicHelp}</span></span>
            </label>
          ) : <p className="text-g-meta text-g-ink-2">{OUTCOME_COPY.referrerPublic}</p>}
          {draftValue === "no_news" ? <p className="text-g-meta text-g-ink-3">{OUTCOME_COPY.noNewsPublic}</p> : null}
          {!online ? <p role="status" className="text-g-meta text-g-ink-2">{OUTCOME_COPY.offlineSave}</p> : null}
          {formError ? <p role="alert" className="text-g-meta font-semibold text-g-ink">{formError}</p> : null}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-g-hairline pt-3">
            <GoalButton size="sm" variant="ghost" disabledReason={busy ? "Saving…" : undefined} onClick={closeSheet}>{OUTCOME_COPY.cancel}</GoalButton>
            <GoalButton
              size="sm" variant="outline" type="submit" busy={busy} busyLabel="Saving…"
              disabledReason={!online ? OUTCOME_COPY.offlineSaveReason : draftValue === null ? OUTCOME_COPY.chooseFirst : undefined}
            >{OUTCOME_COPY.save}</GoalButton>
          </div>
        </form>
      </GoalSheet>
    </section>
  );
}
