// D-057-referrer-continuity.ui: the personal-login sheet. Email + password (purpose-bound inbox link)
// or Google (same provider chooser), then an explicit same-account confirmation. Nothing here signs
// anyone in, merges accounts, or installs a session; closing leaves the account unchanged.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { GoalButton, GoalField, GoalFieldError, GoalSheet, GoalTextInput } from "@/components/goal";
import { continuityEmailSchema, type ContinuityResult } from "@shared/referrerContinuity";
import {
  ContinuityApiError, attachPersonalLogin, cancelContinuityIntent, clearPendingContinuityGoogle,
  continuityFailureCopy, newContinuityOperationId, readPendingContinuityGoogle, recoverContinuityOperation,
  savePendingContinuityGoogle, startPersonalGoogleLink, startPersonalPasswordLink,
  type ContinuityLinkFragment, type ContinuityTokenSource,
} from "@/lib/referrerContinuityApi";

type Step =
  | { kind: "choose" }
  | { kind: "password-sent"; intentId: string; email: string }
  | { kind: "google-confirm"; intentId: string }
  | { kind: "done"; result: ContinuityResult };
type Busy = "" | "password" | "google" | "confirm" | "recover" | "cancel";

const TITLES: Record<Step["kind"], string> = {
  "choose": "Add a personal login",
  "password-sent": "Check your personal email",
  "google-confirm": "Add this personal login?",
  "done": "Personal login added",
};

export type PersonalLoginSheetProps = {
  open: boolean;
  onOpenChange(open: boolean): void;
  userId: string;
  getToken: ContinuityTokenSource;
  online: boolean;
  returnFragment?: ContinuityLinkFragment | null;
  onReturnConsumed?(): void;
  onCommitted(): void | Promise<void>;
  navigate?(url: string): void;
};

export function PersonalLoginSheet({ open, onOpenChange, userId, getToken, online, returnFragment, onReturnConsumed, onCommitted, navigate }: PersonalLoginSheetProps) {
  const emailId = useId();
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Busy>("");
  const recoveredFor = useRef<string | null>(null);
  const latest = useRef({ getToken, onCommitted, onReturnConsumed });
  latest.current = { getToken, onCommitted, onReturnConsumed };
  const recoveryKey = `${userId}:${returnFragment ? JSON.stringify(returnFragment) : ""}`;

  useEffect(() => {
    if (!open) { recoveredFor.current = null; return; }
    if (recoveredFor.current === recoveryKey) return;
    recoveredFor.current = recoveryKey;
    const fragment = returnFragment ?? null;
    if (!fragment) return;
    const consume = () => latest.current.onReturnConsumed?.();
    if (fragment.kind === "invalid") { setError("We couldn't read that sign-in result. Start again."); consume(); return; }
    if (fragment.kind !== "google") { consume(); return; }
    if (fragment.refused) { setError(continuityFailureCopy(fragment.refused)); consume(); return; }
    const pending = readPendingContinuityGoogle(userId);
    if (!pending) {
      setError("We couldn't find the personal login request from this browser. Start again from this page.");
      consume(); return;
    }
    let cancelled = false;
    setBusy("recover"); setError("");
    void (async () => {
      try {
        const operation = await recoverContinuityOperation(latest.current.getToken, pending.operationId);
        if (cancelled) return;
        if (operation.state === "committed" && operation.result) {
          clearPendingContinuityGoogle(userId);
          setStep({ kind: "done", result: operation.result });
          await latest.current.onCommitted();
        } else if (operation.state === "proven") {
          setStep({ kind: "google-confirm", intentId: pending.intentId });
        } else if (operation.state === "pending") {
          setError("Google sign-in hasn't finished yet. Finish it in Google, or cancel and start again.");
        } else {
          clearPendingContinuityGoogle(userId);
          setError(operation.state === "expired" ? "That sign-in expired. Start again." : "That sign-in was cancelled. Start again when you're ready.");
        }
      } catch (reason) {
        if (cancelled) return;
        if (reason instanceof ContinuityApiError && ["proof_invalid", "signed_out", "reauth_required", "session_mismatch"].includes(reason.code)) clearPendingContinuityGoogle(userId);
        setError(reason instanceof ContinuityApiError ? reason.message : continuityFailureCopy("provider_unavailable"));
      } finally {
        if (!cancelled) setBusy("");
      }
      if (!cancelled) consume();
    })();
    return () => { cancelled = true; };
  }, [open, userId, returnFragment, recoveryKey]);

  const reset = useCallback(() => { setStep({ kind: "choose" }); setEmail(""); setError(""); setBusy(""); }, []);

  const cancelIntent = useCallback((intentId: string) => {
    if (!online) return;
    void cancelContinuityIntent(getToken, intentId).catch(() => undefined);
  }, [getToken, online]);

  const closeKeep = useCallback(() => { reset(); onOpenChange(false); }, [reset, onOpenChange]);

  const closeUnchanged = useCallback(() => {
    if (step.kind === "password-sent") cancelIntent(step.intentId);
    if (step.kind === "google-confirm") { cancelIntent(step.intentId); clearPendingContinuityGoogle(userId); }
    reset();
    onOpenChange(false);
  }, [step, cancelIntent, reset, onOpenChange, userId]);

  const backToChoose = useCallback(() => {
    if (step.kind === "password-sent") cancelIntent(step.intentId);
    if (step.kind === "google-confirm") { cancelIntent(step.intentId); clearPendingContinuityGoogle(userId); }
    setStep({ kind: "choose" }); setError(""); setBusy("");
  }, [step, cancelIntent]);

  async function start(method: "password" | "google") {
    if (busy || !online) return;
    const parsed = continuityEmailSchema.safeParse(email.trim());
    if (!parsed.success) { setError("Enter a valid personal email address."); return; }
    setBusy(method); setError("");
    const operationId = newContinuityOperationId();
    try {
      const input = { operationId, method, email: parsed.data };
      const reply = method === "password" ? await startPersonalPasswordLink(getToken, input) : await startPersonalGoogleLink(getToken, input);
      const operation = reply.response;
      if (operation.state === "committed" && operation.result) {
        setStep({ kind: "done", result: operation.result });
        await onCommitted();
        return;
      }
      if (operation.state === "expired" || operation.state === "cancelled") { setError("That request expired. Start again."); return; }
      if (method === "google") {
        if (!reply.authorizationUrl) { setError("A Google sign-in is already in progress for this email. Finish it in the window where it opened, or cancel and start again."); return; }
        savePendingContinuityGoogle(userId, { operationId, intentId: operation.intentId, expiresAt: operation.expiresAt });
        (navigate ?? ((url: string) => { window.location.assign(url); }))(reply.authorizationUrl);
        return;
      }
      setStep({ kind: "password-sent", intentId: operation.intentId, email: parsed.data });
    } catch (reason) {
      setError(reason instanceof ContinuityApiError ? reason.message : continuityFailureCopy("provider_unavailable"));
    } finally {
      setBusy("");
    }
  }

  async function confirmGoogle() {
    if (step.kind !== "google-confirm" || busy) return;
    setBusy("confirm"); setError("");
    try {
      const operation = await attachPersonalLogin(getToken, step.intentId);
      if (operation.state === "committed" && operation.result) {
        clearPendingContinuityGoogle(userId);
        setStep({ kind: "done", result: operation.result });
        await onCommitted();
      } else if (operation.state === "proven") {
        setError("Google is confirmed, but the login wasn't added yet. Try again.");
      } else {
        clearPendingContinuityGoogle(userId);
        setError(operation.state === "expired" ? "That sign-in expired. Start again." : "That sign-in was cancelled. Start again when you're ready.");
        setStep({ kind: "choose" });
      }
    } catch (reason) {
      setError(reason instanceof ContinuityApiError ? reason.message : continuityFailureCopy("provider_unavailable"));
    } finally {
      setBusy("");
    }
  }

  const offlineLine = !online ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You're offline. Reconnect to add a personal login. Nothing was changed.</p> : null;
  const errorLine = error ? <div className="mt-3 rounded-[10px] border border-g-hairline p-3"><GoalFieldError role="alert">{error}</GoalFieldError></div> : null;
  const spacing = { email: "mt-4" };

  return (
    <GoalSheet open={open} onOpenChange={next => { if (next) onOpenChange(true); else closeUnchanged(); }} title={TITLES[step.kind]}>
      <div className="max-h-[calc(100svh-7rem)] overflow-y-auto pb-1">
        {step.kind === "choose" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">Add a personal email and password, or Google, so your referral record stays with you if you change jobs or take a break. Company requests still need your verified work email.</p>
            {offlineLine}
            <div className={spacing.email}>
              <GoalField label="Personal email" htmlFor={emailId} help="Use a personal address, not your work email.">
                <GoalTextInput id={emailId} type="email" inputMode="email" autoComplete="email" value={email}
                  onChange={event => { setEmail(event.target.value); setError(""); }} />
              </GoalField>
            </div>
            {busy === "recover" ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Checking your personal login…</p> : null}
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" busy={busy === "password"} busyLabel="Sending…" disabledReason={!online ? "Reconnect to add a personal login." : undefined} onClick={() => { void start("password"); }}>Email me a link</GoalButton>
              <GoalButton variant="outline" touch="large" busy={busy === "google"} busyLabel="Opening Google…" disabledReason={!online ? "Reconnect to add a personal login." : undefined} onClick={() => { void start("google"); }}>Continue with Google</GoalButton>
              <GoalButton variant="ghost" onClick={closeUnchanged}>Cancel</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "password-sent" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">We sent a one-time link to <strong className="text-g-ink">{step.email}</strong>. Open it in this browser while you're still signed in here to set your password and add this login. The link works once and expires in 10 minutes.</p>
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" onClick={closeKeep}>Done</GoalButton>
              <GoalButton variant="outline" onClick={backToChoose}>Use a different email</GoalButton>
              <GoalButton variant="ghost" onClick={closeUnchanged}>Cancel</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "google-confirm" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">Google confirmed your personal account. Add it as a personal sign-in for this account? You'll stay on the same account and keep your referral record.</p>
            {offlineLine}
            {errorLine}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <GoalButton variant="primary" touch="large" busy={busy === "confirm"} busyLabel="Adding…" disabledReason={!online ? "Reconnect to add this personal login." : undefined} onClick={() => { void confirmGoogle(); }}>Add personal login</GoalButton>
              <GoalButton variant="ghost" onClick={closeUnchanged}>Cancel</GoalButton>
            </div>
          </>
        ) : null}

        {step.kind === "done" ? (
          <>
            <p className="mt-2 text-g-meta text-g-ink-2">You can now sign in with this personal login and keep your referral record. Company requests still need your verified work email.</p>
            <div className="mt-4"><GoalButton variant="primary" touch="large" onClick={() => { reset(); onOpenChange(false); }}>Done</GoalButton></div>
          </>
        ) : null}
      </div>
    </GoalSheet>
  );
}
