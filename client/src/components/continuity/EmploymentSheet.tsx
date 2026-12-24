// D-057-referrer-continuity.ui: employer/gap controls, mounted only while REFERRER_EMPLOYMENT_CHANGE_ENABLED
// is on. One confirm step, current company and consequences before any change, a gap only with a usable
// personal login, an authenticated in-portal code (never standalone login), and no optimistic partial change.
import { useCallback, useEffect, useId, useState } from "react";
import { GoalButton, GoalField, GoalFieldError, GoalSheet, GoalTextInput, GoalVerifiedMark } from "@/components/goal";
import { continuityEmailSchema, type ContinuityResult, type ContinuityState } from "@shared/referrerContinuity";
import {
  ContinuityApiError, cancelContinuityIntent, confirmEmploymentChange, continuityFailureCopy,
  enterEmploymentGap, newContinuityOperationId, startEmploymentChange,
  type ContinuityTokenSource,
} from "@/lib/referrerContinuityApi";

type Step =
  | { kind: "choose" }
  | { kind: "move-email" }
  | { kind: "move-code"; intentId: string; email: string }
  | { kind: "gap-confirm" }
  | { kind: "done"; result: ContinuityResult };
type Busy = "" | "start" | "confirm" | "gap" | "cancel";

const TITLES: Record<Step["kind"], string> = {
  "choose": "Your work details",
  "move-email": "Update your work email",
  "move-code": "Confirm your work email",
  "gap-confirm": "Confirm you've left",
  "done": "Work details updated",
};

export type EmploymentSheetProps = {
  open: boolean;
  onOpenChange(open: boolean): void;
  state: ContinuityState;
  getToken: ContinuityTokenSource;
  online: boolean;
  onCommitted(): void | Promise<void>;
  onStale(): void | Promise<void>;
};

export function EmploymentSheet({ open, onOpenChange, state, getToken, online, onCommitted, onStale }: EmploymentSheetProps) {
  const emailId = useId();
  const codeId = useId();
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Busy>("");
  const [startDraft, setStartDraft] = useState<{ operationId: string; email: string } | null>(null);
  const [gapOperationId, setGapOperationId] = useState<string | null>(null);

  useEffect(() => {
    if (open) return;
    setStep({ kind: "choose" }); setEmail(""); setCode(""); setError(""); setBusy("");
    setStartDraft(null); setGapOperationId(null);
  }, [open]);

  const reset = useCallback(() => { setStep({ kind: "choose" }); setEmail(""); setCode(""); setError(""); setBusy(""); setStartDraft(null); setGapOperationId(null); }, []);
  const closeKeep = useCallback(() => { reset(); onOpenChange(false); }, [reset, onOpenChange]);
  const cancelIntent = useCallback((intentId: string) => {
    if (!online) return;
    void cancelContinuityIntent(getToken, intentId).catch(() => undefined);
  }, [getToken, online]);
  const closeUnchanged = useCallback(() => {
    if (step.kind === "move-code") cancelIntent(step.intentId);
    reset(); onOpenChange(false);
  }, [step, cancelIntent, reset, onOpenChange]);

  const failure = (reason: unknown) => reason instanceof ContinuityApiError ? reason : new ContinuityApiError("provider_unavailable");
  const handleRefusal = async (reason: ContinuityApiError): Promise<boolean> => {
    if (reason.code === "stale_employment") {
      await onStale();
      setError(reason.message);
      setStep({ kind: "choose" });
      setStartDraft(null); setGapOperationId(null);
      return true;
    }
    return false;
  };

  async function sendCode() {
    if (busy || !online) return;
    const parsed = continuityEmailSchema.safeParse(email.trim());
    if (!parsed.success) { setError("Enter a valid work email address."); return; }
    setBusy("start"); setError("");
    const operationId = startDraft && startDraft.email === parsed.data ? startDraft.operationId : newContinuityOperationId();
    setStartDraft({ operationId, email: parsed.data });
    try {
      const operation = await startEmploymentChange(getToken, { operationId, email: parsed.data, expectedEmploymentVersion: state.employmentVersion });
      if (operation.state === "committed" && operation.result) {
        setStep({ kind: "done", result: operation.result });
        await onCommitted();
      } else if (operation.state === "pending") {
        setStep({ kind: "move-code", intentId: operation.intentId, email: parsed.data });
      } else {
        setError(operation.state === "expired" ? "That code request expired. Start again." : "That request was cancelled. Start again when you're ready.");
        setStep({ kind: "move-email" });
      }
    } catch (reason) {
      const resolved = failure(reason);
      if (!await handleRefusal(resolved)) setError(resolved.message);
    } finally { setBusy(""); }
  }

  async function confirmCode() {
    if (step.kind !== "move-code" || busy || !online || code.length !== 6) return;
    setBusy("confirm"); setError("");
    try {
      const operation = await confirmEmploymentChange(getToken, { intentId: step.intentId, email: step.email, code });
      if (operation.state === "committed" && operation.result) {
        setStep({ kind: "done", result: operation.result });
        await onCommitted();
      } else if (operation.state === "proven") {
        setError("That code was accepted, but the change wasn't saved yet. Try again.");
      } else {
        setError(operation.state === "expired" ? "This request expired. Start again." : "This request was cancelled. Start again.");
        setStep({ kind: "choose" });
      }
    } catch (reason) {
      const resolved = failure(reason);
      if (!await handleRefusal(resolved)) setError(resolved.message);
    } finally { setBusy(""); }
  }

  async function confirmGap() {
    if (busy || !online) return;
    setBusy("gap"); setError("");
    const operationId = gapOperationId ?? newContinuityOperationId();
    setGapOperationId(operationId);
    try {
      const operation = await enterEmploymentGap(getToken, { operationId, expectedEmploymentVersion: state.employmentVersion });
      if (operation.state === "committed" && operation.result) {
        reset();
        setStep({ kind: "done", result: operation.result });
        await onCommitted();
      } else if (operation.state === "pending") {
        setError("We couldn't confirm that yet. Try again.");
      } else {
        setError(operation.state === "expired" ? "This request expired. Start again." : "This request was cancelled. Start again.");
        setStep({ kind: "choose" });
      }
    } catch (reason) {
      const resolved = failure(reason);
      if (!await handleRefusal(resolved)) setError(resolved.message);
    } finally { setBusy(""); }
  }

  function backToChoose() {
    if (step.kind === "move-code") cancelIntent(step.intentId);
    setStep({ kind: "choose" }); setCode(""); setError(""); setStartDraft(null); setGapOperationId(null);
  }

  const offlineLine = !online ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You're offline. Reconnect to change your work email. Nothing was changed.</p> : null;
  const errorLine = error ? <div className="mt-3 rounded-[10px] border border-g-hairline p-3"><GoalFieldError role="alert">{error}</GoalFieldError></div> : null;
  const canChange = state.canChangeEmployment && state.personalLogin === "linked";
  const lockedReason = canChange ? undefined : "Add a personal login first so your record stays with you.";

  return (
    <GoalSheet open={open} onOpenChange={next => { if (next) onOpenChange(true); else closeUnchanged(); }} title={TITLES[step.kind]}>
      <div className="max-h-[calc(100svh-7rem)] overflow-y-auto pb-1">
        {step.kind === "choose" ? (
          <>
            {state.employment === "verified" ? (
              <>
                <GoalVerifiedMark as="p" className="mt-3">{`Verified · ${state.companyDomain ?? "work email"}`}</GoalVerifiedMark>
                <p className="mt-1 text-g-label text-g-ink">{state.companyName}</p>
                <p className="mt-2 text-g-meta text-g-ink-2">If you change your work email, access to your old company's requests ends and anything still open there goes back to colleagues. Your private record stays with you.</p>
              </>
            ) : state.employment === "gap" ? (
              <p className="mt-2 text-g-meta text-g-ink-2">You're between companies. Add your next work email so colleagues there can reach you. Your private record stays with you.</p>
            ) : (
              <p className="mt-2 text-g-meta text-g-ink-2">No verified work email yet. Verify one to unlock company requests.</p>
            )}
            {!canChange && state.employment === "verified" ? <p className="mt-2 text-g-meta text-g-ink-2">{lockedReason}</p> : null}
            {offlineLine}
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {state.employment === "verified" ? (
                <>
                  <GoalButton variant="primary" touch="large" disabledReason={!online ? "Reconnect to change your work email." : lockedReason} onClick={() => { setError(""); setStep({ kind: "move-email" }); }}>Update work email</GoalButton>
                  <GoalButton variant="outline" touch="large" disabledReason={!online ? "Reconnect to change your work email." : lockedReason} onClick={() => { setError(""); setStep({ kind: "gap-confirm" }); }}>I've left this company</GoalButton>
                </>
              ) : state.employment === "gap" ? (
                <GoalButton variant="primary" touch="large" disabledReason={!online ? "Reconnect to add your next work email." : lockedReason} onClick={() => { setError(""); setStep({ kind: "move-email" }); }}>Add work email</GoalButton>
              ) : null}
              <GoalButton variant="ghost" onClick={closeKeep}>Close</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "move-email" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">{state.employment === "verified" ? "We'll send a 6-digit code to your new work email. Your old company's access ends only after you confirm." : "We'll send a 6-digit code to your work email."}</p>
            {offlineLine}
            <div className="mt-4">
              <GoalField label="New work email" htmlFor={emailId} help="Use your company email at your new employer.">
                <GoalTextInput id={emailId} type="email" inputMode="email" autoComplete="email" value={email}
                  onChange={event => { setEmail(event.target.value); setError(""); }} />
              </GoalField>
            </div>
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" busy={busy === "start"} busyLabel="Sending…" disabledReason={!online ? "Reconnect to send the code." : undefined} onClick={() => { void sendCode(); }}>Send code</GoalButton>
              <GoalButton variant="ghost" onClick={backToChoose}>Back</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "move-code" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">We sent a 6-digit code to <strong className="text-g-ink">{step.email}</strong>. Enter it to confirm your work email change. It expires in 10 minutes.</p>
            {offlineLine}
            <div className="mt-4">
              <GoalField label="6-digit code" htmlFor={codeId}>
                <GoalTextInput id={codeId} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                  onChange={event => { setCode(event.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }} />
              </GoalField>
            </div>
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" busy={busy === "confirm"} busyLabel="Confirming…" disabledReason={!online ? "Reconnect to confirm." : code.length === 6 ? undefined : "Enter the 6-digit code first."} onClick={() => { void confirmCode(); }}>Confirm change</GoalButton>
              <GoalButton variant="outline" onClick={() => { cancelIntent(step.intentId); setStep({ kind: "move-email" }); setCode(""); setError(""); setStartDraft(null); }}>Use a different email</GoalButton>
              <GoalButton variant="ghost" onClick={closeUnchanged}>Cancel</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "gap-confirm" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">Your work-email access at {state.companyName ?? "your employer"} ends today. Active referral requests there are handed back to colleagues. Your private record stays private and stays with you.</p>
            {offlineLine}
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" busy={busy === "gap"} busyLabel="Confirming…" disabledReason={!online ? "Reconnect to confirm." : lockedReason} onClick={() => { void confirmGap(); }}>Confirm I've left</GoalButton>
              <GoalButton variant="ghost" onClick={() => { setError(""); setStep({ kind: "choose" }); }}>Back</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "done" ? (
          <>
            {step.result.kind === "employment_gap" ? (
              <p className="mt-2 text-g-meta text-g-ink-2">You're between companies. Your private record stays private and stays with you.</p>
            ) : (
              <>
                {step.result.state.companyDomain ? <GoalVerifiedMark as="p" className="mt-3">{`Verified · ${step.result.state.companyDomain}`}</GoalVerifiedMark> : null}
                <p className="mt-2 text-g-meta text-g-ink-2">Your work email is updated. Old company access ended, and your private record stays with you.</p>
              </>
            )}
            <div className="mt-4"><GoalButton variant="primary" touch="large" onClick={closeKeep}>Done</GoalButton></div>
          </>
        ) : null}
      </div>
    </GoalSheet>
  );
}
