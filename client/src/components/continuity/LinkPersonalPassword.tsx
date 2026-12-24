// D-057-referrer-continuity.ui: the purpose-bound password setter opened from the linking email.
// The token/intent arrive in memory only, the person submits explicitly, and this component calls only
// the continuity confirm route. It never uses the ordinary reset verifier/finalizer and never signs in.
import { Check, Circle, Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalField, GoalFieldError, GoalNextStep, GoalTextInput } from "@/components/goal";
import { passwordPolicyError } from "@shared/passwordAuth";
import {
  ContinuityApiError, confirmPersonalPasswordLink, continuityFailureCopy,
  type ContinuityLinkFragment,
} from "@/lib/referrerContinuityApi";

export type PasswordLinkFragment = Extract<ContinuityLinkFragment, { kind: "password" }> | Extract<ContinuityLinkFragment, { kind: "invalid" }>;
export const PASSWORD_LINK_GOAL_LINE = "Add a personal sign-in and set your password.";

export function LinkPersonalPassword({ fragment }: { fragment: PasswordLinkFragment }) {
  const { getToken } = useAuth();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  if (fragment.kind === "invalid") {
    return (
      <GoalNextStep>
        <h2 className="mt-3 text-g-label text-g-ink">This link is incomplete</h2>
        <p className="mt-1 text-g-meta text-g-ink-2">Start again from Settings to get a new personal-login link. Nothing was changed.</p>
        <GoalButton variant="primary" asChild className="mt-4 w-full"><Link href="/settings?section=account">Go to Settings</Link></GoalButton>
      </GoalNextStep>
    );
  }

  if (done) {
    return (
      <GoalNextStep>
        <h2 className="mt-3 text-g-label text-g-ink">Personal login added</h2>
        <p className="mt-1 text-g-meta text-g-ink-2">Use this personal email and password to sign in. You'll stay on the same account and keep your referral record. Company requests still need your verified work email.</p>
        <GoalButton variant="primary" asChild className="mt-4 w-full"><Link href="/settings?section=account">Back to Settings</Link></GoalButton>
      </GoalNextStep>
    );
  }

  const rules = [
    ["At least 10 characters", password.length >= 10],
    ["A number or symbol", /[\d\W]/.test(password)],
    ["Passwords match", password.length > 0 && password === confirm],
  ] as const;
  const rulesPass = rules.every(rule => rule[1]);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || fragment.kind !== "password") return;
    const policy = passwordPolicyError(password, confirm);
    if (policy) { setError(policy); return; }
    setBusy(true); setError("");
    try {
      const operation = await confirmPersonalPasswordLink(getToken, { intentId: fragment.intentId, resetToken: fragment.resetToken, password });
      if (operation.state === "committed" && operation.result) {
        setPassword(""); setConfirm("");
        setDone(true);
      } else if (operation.state === "proven") {
        setError("That password was set, but the login wasn't added yet. Try again.");
      } else if (operation.state === "expired" || operation.state === "cancelled") {
        setError(continuityFailureCopy("proof_expired"));
      } else {
        setError(continuityFailureCopy("invalid_response"));
      }
    } catch (reason) {
      setError(reason instanceof ContinuityApiError ? reason.message : continuityFailureCopy("provider_unavailable"));
    } finally { setBusy(false); }
  }

  return (
    <GoalNextStep reason="Choose a password you do not use anywhere else. It works once, in the browser where you asked.">
      <form className="mt-4 grid gap-3" onSubmit={submit} noValidate>
        <input type="email" name="username" autoComplete="username" readOnly className="sr-only" tabIndex={-1} aria-hidden="true" />
        <GoalField label="New password" htmlFor="continuity-link-password">
          <div className="relative">
            <GoalTextInput id="continuity-link-password" type={show ? "text" : "password"} autoComplete="new-password" value={password} className="pr-12"
              onChange={event => { setPassword(event.target.value); setError(""); }} />
            <button type="button" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow(value => !value)}
              className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center text-g-ink-2 hover:text-g-ink">
              {show ? <EyeOff aria-hidden="true" className="size-4" strokeWidth={1.75} /> : <Eye aria-hidden="true" className="size-4" strokeWidth={1.75} />}
            </button>
          </div>
        </GoalField>
        <GoalField label="Confirm password" htmlFor="continuity-link-confirm">
          <GoalTextInput id="continuity-link-confirm" type={show ? "text" : "password"} autoComplete="new-password" value={confirm}
            onChange={event => { setConfirm(event.target.value); setError(""); }} />
        </GoalField>
        <ul className="grid gap-1" aria-label="Password rules">
          {rules.map(([label, passed]) => (
            <li key={label} data-passed={passed ? "true" : "false"} className={`flex items-center gap-2 text-g-meta ${passed ? "text-g-ink" : "text-g-ink-3"}`}>
              {passed ? <Check aria-hidden="true" className="size-4" strokeWidth={1.75} /> : <Circle aria-hidden="true" className="size-4" strokeWidth={1.75} />}
              {label}
            </li>
          ))}
        </ul>
        {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
        <GoalButton type="submit" variant="primary" touch="large" className="w-full" busy={busy} busyLabel="Adding…" disabledReason={rulesPass ? undefined : "Meet the three password rules first"}>Add personal login</GoalButton>
      </form>
    </GoalNextStep>
  );
}
