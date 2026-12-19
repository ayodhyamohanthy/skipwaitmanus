// D-494: the one sheet after a first sign-in that offers to save a password with the browser.
// WorkOS holds the password; SkipWait never stores one. The hidden username field and new-password input let
// the browser's own password manager offer to save the pair.
import { useState } from "react";
import { REFERRER_PASSWORD_SAVE_PATH } from "@shared/emailSignIn";
import { PASSWORD_AUTH_COPY } from "@shared/passwordAuth";
import { GoalButton, GoalField, GoalTextInput } from "@/components/goal";
import { markPasswordOfferDeclined } from "@/pages/goal/sign-in/passwordOfferPolicy";

export type SavePasswordOutcome = "saved" | "declined" | "failed";

export function SavePasswordSheet({ email, onDone, plane = "referrer", endpoint = REFERRER_PASSWORD_SAVE_PATH, nowMs = Date.now() }: {
  email: string;
  onDone: (outcome: SavePasswordOutcome) => void;
  plane?: "seeker" | "referrer";
  endpoint?: string;
  nowMs?: number;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    if (busy) return;
    if (password.length < 10 || !/[\d\W]/.test(password)) {
      setError(PASSWORD_AUTH_COPY.weak_password);
      return;
    }
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body?.ok !== true) {
        setError(typeof body?.message === "string" ? body.message : PASSWORD_AUTH_COPY.temporarily_unavailable);
        return;
      }
      onDone("saved");
    } catch {
      setError(PASSWORD_AUTH_COPY.temporarily_unavailable);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="w-full rounded-[10px] border border-g-hairline bg-g-surface-sunken p-4"
      onSubmit={event => { event.preventDefault(); void save(); }}
    >
      <p className="text-g-small font-semibold text-g-ink">Save a password so next time is one tap</p>
      <p className="mt-1 text-g-meta text-g-ink-2">Your browser can remember it. You can always use a work-email code instead.</p>
      <input type="email" name="username" autoComplete="username" value={email} readOnly className="sr-only" tabIndex={-1} aria-hidden="true" />
      <div className="mt-3">
        <GoalField label="Password" htmlFor="goal-save-password">
          <GoalTextInput id="goal-save-password" type="password" name="new-password" autoComplete="new-password" value={password}
            onChange={event => { setPassword(event.target.value); setError(""); }} />
        </GoalField>
      </div>
      {error ? <p role="alert" className="mt-3 rounded-[10px] border border-g-crimson/40 p-3 text-g-small text-g-crimson">{error}</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <GoalButton variant="primary" busy={busy} busyLabel="Saving…" disabledReason={password ? undefined : "Enter a password first."} onClick={() => { void save(); }}>Save</GoalButton>
        <button type="button" className="text-g-meta font-semibold text-g-ink underline underline-offset-2" onClick={() => { markPasswordOfferDeclined(email, plane, nowMs); onDone("declined"); }}>Not now</button>
      </div>
    </form>
  );
}
